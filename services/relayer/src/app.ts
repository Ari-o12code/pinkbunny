// Fee relayer: opens sponsored accounts and pays for mint_and_forward. It never holds user funds.
import { Hono, type Context } from "hono";
import {
  Account,
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  StrKey,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  DOMAIN,
  clientReport,
  memoryLimiters,
  ReplayGuard,
  SOURCES,
  STELLAR,
  SponsorMeter,
  SponsorPolicyError,
  buildSponsoredAccountTx,
  checkAttestedMessage,
  checkEscrowCall,
  DEFAULT_LIMITS,
  escrowOp,
  usdcUnits7,
  checkSponsoredAccountTx,
  checkSponsoredInvoke,
  checkSponsoredPayment,
  mintAndForwardOp,
  signedBy,
  type BridgeFees,
  type IrisMessage,
  type LimiterFactory,
  type Meter,
  type Replay,
} from "@cashout/core";

/** Another sponsor transaction took this sequence number, so nothing landed and a rebuild is safe. */
export class StaleSequenceError extends Error {}

export interface RelayerDeps {
  sponsor: Keypair;
  loadSponsor(): Promise<Account>;
  accountExists(id: string): Promise<boolean>;
  submitClassic(tx: Transaction | FeeBumpTransaction): Promise<string>;
  prepare(tx: Transaction): Promise<Transaction>;
  sendInvoke(tx: Transaction | FeeBumpTransaction): Promise<string>;
  getAttestation(sourceDomain: number, txHash: string): Promise<IrisMessage | null>;
  /** Circle's fast fees and allowance. Without it every quote is a standard transfer. */
  getBridgeFees?(): Promise<BridgeFees>;
  clientId(c: Context): string;
  meter?: Meter;
  replay?: Replay;
  minAmount?: bigint; // USDC base units, 6 decimals
  maxAmount?: bigint;
  passphrase?: string;
  origins?: string[]; // browser origins allowed to call the relayer
  payees?: string[]; // payout partner accounts users may pay with a sponsored fee
  escrow?: { contract: string; lps: string[] }; // P2P escrow calls the sponsor pays for
  /** The user's account with its current sequence, or null if it is not open. */
  loadAccount?(id: string): Promise<Account | null>;
  pending?: PendingMints;
  retryPauseMs?: number;
  /** Per-minute request limits. Hosted runs keep them in the database. */
  limiters?: LimiterFactory;
  /** Keeps work running after the response is sent. */
  background?: (work: Promise<unknown>) => void;
}

export interface PendingMint {
  txHash: string;
  sourceDomain: number;
  recipient: string;
}

/** Burns the relayer still has to mint, so a closed tab doesn't strand them. */
export interface PendingMints {
  add(m: PendingMint): Promise<void>;
  due(limit: number): Promise<PendingMint[]>;
  tried(txHash: string): Promise<void>;
  done(txHash: string): Promise<void>;
  /** True for one caller at a time, at most once per gap, and only when burns are waiting. */
  claimSweep?(gapSecs: number): Promise<boolean>;
}

export function memoryPending(): PendingMints {
  const rows = new Map<string, PendingMint & { tries: number }>();
  return {
    async add(m) {
      if (!rows.has(m.txHash)) rows.set(m.txHash, { ...m, tries: 0 });
    },
    async due(limit) {
      return [...rows.values()].sort((a, b) => a.tries - b.tries).slice(0, limit);
    },
    async tried(txHash) {
      const r = rows.get(txHash);
      if (r && ++r.tries >= MAX_TRIES) rows.delete(txHash);
    },
    async done(txHash) {
      rows.delete(txHash);
    },
  };
}

const SWEEP_GAP_SECS = 60;

const SOLANA_SIG = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const EVM_HASH = /^0x[0-9a-fA-F]{64}$/;
const PAYMENT_BASE_FEE = "1000"; // stroops per operation, inner payment plus the bump
const MAX_PAYMENT_FEE = 200_000;
export const MAX_TRIES = 30;
const validHash = (domain: number, h: string) => (domain === DOMAIN.solana ? SOLANA_SIG : EVM_HASH).test(h);

export function createApp(d: RelayerDeps) {
  const app = new Hono();
  const passphrase = d.passphrase ?? STELLAR.passphrase;
  const meter = d.meter ?? new SponsorMeter();
  const replay = d.replay ?? new ReplayGuard();
  const minAmount = d.minAmount ?? 40_000n;
  const maxAmount = d.maxAmount ?? 5_000_000_000n;
  const limit = d.limiters ?? memoryLimiters;
  const builds = limit("relayer-builds", 10, 60_000);
  const lookups = limit("relayer-lookups", 60, 60_000);
  const reports = limit("relayer-reports", 10, 60_000);

  const logged = (what: string, e: unknown) => console.error(`${what}: ${e instanceof Error ? e.message : e}`);
  const bad = (c: Context, error: string, status: 400 | 404 | 409 | 422 | 429 | 502 = 400) => c.json({ error }, status);
  const body = async (c: Context) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  const policyError = (c: Context, e: unknown) => {
    if (!(e instanceof SponsorPolicyError)) throw e;
    const limited = e.message === "rate limited" || e.message === "daily budget spent";
    return bad(c, e.message, limited ? 429 : 400);
  };

  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "no-store");
  });
  // Only the PinkBunny site and widget hosts may call from a browser. Rate limits still apply to everyone.
  const origins = new Set(d.origins ?? []);
  app.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    const allowed = origin !== undefined && origins.has(origin);
    if (c.req.method === "OPTIONS") {
      if (!allowed) return c.body(null, 403);
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Access-Control-Allow-Headers", "Content-Type");
      c.header("Access-Control-Allow-Methods", "POST");
      c.header("Vary", "Origin");
      return c.body(null, 204);
    }
    await next();
    if (allowed) c.header("Access-Control-Allow-Origin", origin);
    c.header("Vary", "Origin");
  });

  // Errors the page shows as one plain line, logged masked so a failure can be traced. Nothing is stored.
  app.post("/v1/client-errors", async (c) => {
    if (await reports.allow(d.clientId(c))) console.warn(`client error ${clientReport(await body(c))}`);
    return c.body(null, 204);
  });

  // Step 1: the relayer builds the opening transaction. The user signs it on their device.
  app.post("/v1/accounts", async (c) => {
    if (!(await builds.allow(d.clientId(c)))) return bad(c, "too many requests", 429);
    const { account } = await body(c);
    if (typeof account !== "string" || !StrKey.isValidEd25519PublicKey(account)) return bad(c, "invalid account");
    if (await d.accountExists(account)) return bad(c, "account already exists", 409);
    const tx = buildSponsoredAccountTx({ sponsor: await d.loadSponsor(), newAccount: account, passphrase });
    return c.json({ transaction: tx.toXDR(), network_passphrase: passphrase });
  });

  // Step 2: the signed transaction comes back. The sponsor signs only the exact opening shape.
  app.post("/v1/accounts/submit", async (c) => {
    const { transaction } = await body(c);
    if (typeof transaction !== "string") return bad(c, "transaction required");
    let tx: Transaction;
    try {
      const parsed = TransactionBuilder.fromXDR(transaction, passphrase);
      if (parsed instanceof FeeBumpTransaction) return bad(c, "fee bumps are not accepted");
      tx = parsed;
    } catch {
      return bad(c, "unreadable transaction");
    }
    let user: string;
    try {
      user = checkSponsoredAccountTx(tx, d.sponsor.publicKey());
    } catch (e) {
      return policyError(c, e);
    }
    if (!signedBy(tx, user)) return bad(c, "the new account has not signed");
    try {
      await meter.charge(d.clientId(c), "account", Number(tx.fee));
    } catch (e) {
      return policyError(c, e);
    }
    tx.sign(d.sponsor);
    try {
      return c.json({ hash: await d.submitClassic(tx), account: user });
    } catch (e) {
      logged("account submit", e);
      // Horizon can time out on a transaction that still landed.
      if (await d.accountExists(user).catch(() => false))
        return c.json({ hash: Buffer.from(tx.hash()).toString("hex"), account: user });
      return bad(c, "submission failed", 502);
    }
  });

  // Payment to a payout partner. The user signs it, the sponsor wraps it in a fee bump.
  const payees = new Set(d.payees ?? []);
  app.post("/v1/payments", async (c) => {
    if (!(await builds.allow(d.clientId(c)))) return bad(c, "too many requests", 429);
    const { transaction } = await body(c);
    if (typeof transaction !== "string") return bad(c, "transaction required");
    let tx: Transaction;
    try {
      const parsed = TransactionBuilder.fromXDR(transaction, passphrase);
      if (parsed instanceof FeeBumpTransaction) return bad(c, "fee bumps are not accepted");
      tx = parsed;
    } catch {
      return bad(c, "unreadable transaction");
    }
    let bump: FeeBumpTransaction;
    try {
      const { user } = checkSponsoredPayment(tx, payees, d.sponsor.publicKey());
      if (!signedBy(tx, user)) return bad(c, "the user has not signed");
      bump = TransactionBuilder.buildFeeBumpTransaction(d.sponsor, PAYMENT_BASE_FEE, tx, passphrase);
      if (Number(bump.fee) > MAX_PAYMENT_FEE) return bad(c, "fee over cap");
      await meter.charge(d.clientId(c), "payment", Number(bump.fee));
    } catch (e) {
      return policyError(c, e);
    }
    bump.sign(d.sponsor);
    try {
      return c.json({ hash: await d.submitClassic(bump) });
    } catch (e) {
      logged("payment submit", e);
      return bad(c, "submission failed", 502);
    }
  });

  // P2P escrow: the relayer builds and simulates the call, the user signs it, the sponsor fee-bumps it.
  const escrow = d.escrow && {
    contract: d.escrow.contract,
    lps: new Set(d.escrow.lps),
    sponsor: d.sponsor.publicKey(),
  };
  const readEscrowTx = (xdrText: unknown): Transaction | string => {
    if (typeof xdrText !== "string") return "transaction required";
    try {
      const parsed = TransactionBuilder.fromXDR(xdrText, passphrase);
      return parsed instanceof FeeBumpTransaction ? "fee bumps are not accepted" : parsed;
    } catch {
      return "unreadable transaction";
    }
  };

  app.post("/v1/escrow/build", async (c) => {
    if (!escrow || !d.loadAccount) return bad(c, "p2p is not open", 404);
    if (!(await builds.allow(d.clientId(c)))) return bad(c, "too many requests", 429);
    const b = await body(c);
    const account = typeof b.account === "string" ? b.account : "";
    if (!StrKey.isValidEd25519PublicKey(account)) return bad(c, "invalid account");
    let op: ReturnType<typeof escrowOp>;
    if (b.fn === "open") {
      const amount = typeof b.amount === "string" ? usdcUnits7(b.amount) : null;
      const ref = typeof b.payout_ref === "string" && /^[0-9a-f]{64}$/.test(b.payout_ref) ? b.payout_ref : null;
      if (amount === null || !ref || typeof b.lp !== "string") return bad(c, "invalid order");
      op = escrowOp(escrow.contract, "open", { user: account, lp: b.lp, amount, payoutRef: Buffer.from(ref, "hex") });
    } else if (b.fn === "release" || b.fn === "refund") {
      if (typeof b.order_id !== "string" || !/^\d{1,19}$/.test(b.order_id)) return bad(c, "invalid order_id");
      op = escrowOp(escrow.contract, b.fn, BigInt(b.order_id));
    } else return bad(c, "unknown function");
    const source = await d.loadAccount(account);
    if (!source) return bad(c, "your Stellar account is not open yet", 404);
    let prepared: Transaction;
    try {
      const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: passphrase })
        .addOperation(op)
        .setTimeout(300)
        .build();
      prepared = await d.prepare(tx);
    } catch {
      return bad(c, "the escrow would refuse this call", 422);
    }
    try {
      checkEscrowCall(prepared, escrow);
    } catch (e) {
      return policyError(c, e);
    }
    return c.json({ transaction: prepared.toXDR(), network_passphrase: passphrase });
  });

  app.post("/v1/escrow/submit", async (c) => {
    if (!escrow) return bad(c, "p2p is not open", 404);
    const tx = readEscrowTx((await body(c)).transaction);
    if (typeof tx === "string") return bad(c, tx);
    let bump: FeeBumpTransaction;
    try {
      const { user } = checkEscrowCall(tx, escrow);
      if (!signedBy(tx, user)) return bad(c, "the user has not signed");
      bump = TransactionBuilder.buildFeeBumpTransaction(d.sponsor, PAYMENT_BASE_FEE, tx, passphrase);
      if (Number(bump.fee) > DEFAULT_LIMITS.maxInvokeFeeStroops) return bad(c, `fee over cap (${bump.fee} stroops)`);
      await meter.charge(d.clientId(c), "invoke", Number(bump.fee));
    } catch (e) {
      return policyError(c, e);
    }
    bump.sign(d.sponsor);
    try {
      return c.json({ hash: await d.sendInvoke(bump) });
    } catch (e) {
      logged("escrow submit", e);
      return bad(c, "submission failed", 502);
    }
  });

  // Circle's fast-transfer fees, cached so quotes do not hit Circle on every keystroke.
  let fees: { at: number; value: Promise<BridgeFees> } | null = null;
  app.get("/v1/bridge-fees", async (c) => {
    if (!(await lookups.allow(d.clientId(c)))) return bad(c, "too many requests", 429);
    kickSweep();
    if (!d.getBridgeFees) return c.json({ allowance: 0, fast: {} });
    if (!fees || Date.now() - fees.at > 60_000) fees = { at: Date.now(), value: d.getBridgeFees() };
    try {
      return c.json(await fees.value);
    } catch {
      fees = null;
      return bad(c, "fee service unavailable", 502);
    }
  });

  type MintResult =
    | { status: 202; body: { status: "pending" } }
    | { status: 200; body: { status: "submitted"; hash: string; amount: string } }
    | { status: 400 | 409 | 422 | 429 | 502; body: { error: string; problems?: string[] } };

  const mint = async (m: PendingMint, client: string, perHour?: number): Promise<MintResult> => {
    let att: IrisMessage | null;
    try {
      att = await d.getAttestation(m.sourceDomain, m.txHash);
    } catch {
      return { status: 502, body: { error: "attestation service unavailable" } };
    }
    if (!att) return { status: 202, body: { status: "pending" } };

    let check: ReturnType<typeof checkAttestedMessage>;
    try {
      check = checkAttestedMessage(att.message, { recipient: m.recipient, sourceDomain: m.sourceDomain, maxAmount });
    } catch {
      return { status: 422, body: { error: "unreadable message" } };
    }
    if (!check.ok) return { status: 422, body: { error: "message refused", problems: check.problems } };
    if (check.parsed.burn.amount < minAmount) return { status: 422, body: { error: "amount under minimum" } };
    if (!(await replay.claim(check.key))) return { status: 409, body: { error: "already relayed" } };

    let charged = false;
    for (let attempt = 1; ; attempt++) {
      try {
        const tx = new TransactionBuilder(await d.loadSponsor(), { fee: "100", networkPassphrase: passphrase })
          .addOperation(mintAndForwardOp(att.message, att.attestation))
          .setTimeout(120)
          .build();
        const prepared = await d.prepare(tx);
        checkSponsoredInvoke(prepared);
        if (!charged) await meter.charge(client, "invoke", Number(prepared.fee), perHour);
        charged = true;
        prepared.sign(d.sponsor);
        const hash = await d.sendInvoke(prepared);
        return { status: 200, body: { status: "submitted", hash, amount: check.netAmount.toString() } };
      } catch (e) {
        if (e instanceof StaleSequenceError && attempt < 4) {
          console.warn(`mint retry ${attempt}: sponsor sequence taken`);
          await new Promise((ok) => setTimeout(ok, d.retryPauseMs ?? 3_000));
          continue;
        }
        return mintFailed(e, check.key);
      }
    }
  };

  const mintFailed = async (e: unknown, key: string): Promise<MintResult> => {
    await replay.release(key);
    if (e instanceof SponsorPolicyError) {
      const limited = e.message === "rate limited" || e.message === "daily budget spent";
      return { status: limited ? 429 : 400, body: { error: e.message } };
    }
    logged("mint submit", e);
    return { status: 502, body: { error: "mint submission failed" } };
  };

  // Mint: the relayer reads the attested message from Circle itself and checks it before paying.
  app.post("/v1/mints", async (c) => {
    if (!(await lookups.allow(d.clientId(c)))) return bad(c, "too many requests", 429);
    const b = await body(c);
    const sourceDomain = Number(b.source_domain);
    const txHash = typeof b.tx_hash === "string" ? b.tx_hash : "";
    const recipient = typeof b.recipient === "string" ? b.recipient : "";
    if (!SOURCES[sourceDomain]) return bad(c, "unsupported source domain");
    if (!validHash(sourceDomain, txHash)) return bad(c, "invalid tx_hash");
    if (!StrKey.isValidEd25519PublicKey(recipient)) return bad(c, "invalid recipient");

    const m = { sourceDomain, txHash, recipient };
    const r = await mint(m, d.clientId(c));
    if (r.status === 202 || r.status === 429 || r.status === 502)
      await d.pending?.add(m).catch((e) => logged("pending add", e));
    if (r.status === 200 || r.status === 409) await d.pending?.done(txHash).catch((e) => logged("pending done", e));
    return c.json(r.body, r.status);
  });

  // Retries burns whose mint never landed. A burn still waiting for Circle keeps its tries.
  let lastSweep = 0;
  const claimSweep = async () => {
    if (!d.pending) return false;
    if (d.pending.claimSweep) return d.pending.claimSweep(SWEEP_GAP_SECS);
    if (Date.now() - lastSweep < SWEEP_GAP_SECS * 1000) return false;
    lastSweep = Date.now();
    return true;
  };
  const sweep = async () => {
    if (!d.pending || !(await claimSweep())) return 0;
    const due = await d.pending.due(10);
    for (const m of due) {
      const r = await mint(m, "sweep", DEFAULT_LIMITS.sweepPerHour);
      if (r.status === 200 || r.status === 409 || r.status === 422) await d.pending.done(m.txHash);
      else if (r.status !== 202) await d.pending.tried(m.txHash);
    }
    return due.length;
  };
  // Any visit that reads the fees also finishes waiting burns, so they don't wait for the scheduled job.
  function kickSweep() {
    if (!d.pending) return;
    const work = sweep().catch((e) => logged("sweep", e));
    if (d.background) d.background(work);
  }

  // Anyone may call it: it only finishes work already on record.
  app.post("/v1/mints/sweep", async (c) => c.json({ ok: true, tried: await sweep() }));

  return app;
}
