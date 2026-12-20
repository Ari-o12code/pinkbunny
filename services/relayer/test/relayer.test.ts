import { describe, expect, it, vi } from "vitest";
import {
  Account,
  Asset,
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
  type Transaction,
} from "@stellar/stellar-sdk";
import {
  DEFAULT_LIMITS,
  DOMAIN,
  SOURCES,
  STELLAR,
  SponsorMeter,
  buildCctpMessage,
  contractToBytes32,
  encodeForwarderHookData,
  signedBy,
  toHex,
  type IrisMessage,
} from "@cashout/core";
import { StaleSequenceError, createApp, memoryPending, type RelayerDeps } from "../src/app.js";

const sponsor = Keypair.random();
const fwd = contractToBytes32(STELLAR.cctpForwarder);
const SOL_SIG = "5".repeat(87);

const message = (recipient: string, amount = 2_000_000n, nonce = 7) =>
  toHex(
    buildCctpMessage({
      version: 1,
      sourceDomain: DOMAIN.solana,
      destinationDomain: DOMAIN.stellar,
      nonce: new Uint8Array(32).fill(nonce),
      sender: SOURCES[DOMAIN.solana].messenger,
      recipient: contractToBytes32(STELLAR.messengerMinter),
      destinationCaller: fwd,
      minFinalityThreshold: 2000,
      finalityThresholdExecuted: 2000,
      burn: {
        version: 1,
        burnToken: SOURCES[DOMAIN.solana].usdc,
        mintRecipient: fwd,
        amount,
        messageSender: new Uint8Array(32),
        maxFee: 0n,
        feeExecuted: 0n,
        expirationBlock: 0n,
        hookData: encodeForwarderHookData(recipient),
      },
    }),
  );

function setup(over: Partial<RelayerDeps> = {}) {
  let seq = 100n;
  const sent: (Transaction | FeeBumpTransaction)[] = [];
  const deps: RelayerDeps = {
    sponsor,
    loadSponsor: async () => new Account(sponsor.publicKey(), String(seq++)),
    accountExists: async () => false,
    submitClassic: async (tx) => (sent.push(tx), "classic-hash"),
    prepare: async (tx) => tx,
    sendInvoke: async (tx) => (sent.push(tx), "invoke-hash"),
    getAttestation: async () => null,
    clientId: () => "client-1",
    ...over,
  };
  return { app: createApp(deps), sent };
}

const post = (app: ReturnType<typeof setup>["app"], path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const sponsorSigned = (tx: Transaction | FeeBumpTransaction) => signedBy(tx as Transaction, sponsor.publicKey());

describe("sponsored accounts", () => {
  it("builds, takes the user's signature and adds the sponsor's", async () => {
    const { app, sent } = setup();
    const user = Keypair.random();
    const r = await post(app, "/v1/accounts", { account: user.publicKey() });
    expect(r.status).toBe(200);
    const { transaction } = (await r.json()) as { transaction: string };
    const tx = TransactionBuilder.fromXDR(transaction, STELLAR.passphrase) as Transaction;
    expect(sponsorSigned(tx)).toBe(false);

    tx.sign(user);
    const s = await post(app, "/v1/accounts/submit", { transaction: tx.toXDR() });
    expect(s.status).toBe(200);
    expect(await s.json()).toEqual({ hash: "classic-hash", account: user.publicKey() });
    expect(sponsorSigned(sent[0])).toBe(true);
  });

  it("reports an opening that landed although Horizon timed out, and fails one that did not", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let exists = false;
    const { app } = setup({
      accountExists: async () => exists,
      submitClassic: async () => {
        throw new Error("504 Gateway Timeout");
      },
    });
    const open = async () => {
      const user = Keypair.random();
      const { transaction } = (await (await post(app, "/v1/accounts", { account: user.publicKey() })).json()) as {
        transaction: string;
      };
      const tx = TransactionBuilder.fromXDR(transaction, STELLAR.passphrase) as Transaction;
      tx.sign(user);
      return { tx, user };
    };
    const lost = await open();
    expect((await post(app, "/v1/accounts/submit", { transaction: lost.tx.toXDR() })).status).toBe(502);
    const landed = await open();
    exists = true;
    const r = await post(app, "/v1/accounts/submit", { transaction: landed.tx.toXDR() });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      hash: Buffer.from(landed.tx.hash()).toString("hex"),
      account: landed.user.publicKey(),
    });
    quiet.mockRestore();
  });

  it("refuses an unsigned opening, an existing account and bad input", async () => {
    const { app } = setup();
    const user = Keypair.random();
    const { transaction } = (await (await post(app, "/v1/accounts", { account: user.publicKey() })).json()) as {
      transaction: string;
    };
    expect((await post(app, "/v1/accounts/submit", { transaction })).status).toBe(400);
    expect((await post(app, "/v1/accounts/submit", { transaction: "AAAA" })).status).toBe(400);
    expect((await post(app, "/v1/accounts", { account: "nope" })).status).toBe(400);
    const existing = setup({ accountExists: async () => true });
    expect((await post(existing.app, "/v1/accounts", { account: user.publicKey() })).status).toBe(409);
  });

  it("refuses a transaction that is not the opening shape", async () => {
    const { app, sent } = setup();
    const user = Keypair.random();
    const other = new TransactionBuilder(new Account(sponsor.publicKey(), "1"), {
      fee: "100",
      networkPassphrase: STELLAR.passphrase,
    })
      .addOperation(
        (await import("@stellar/stellar-sdk")).Operation.payment({
          destination: user.publicKey(),
          asset: (await import("@stellar/stellar-sdk")).Asset.native(),
          amount: "100",
        }),
      )
      .setTimeout(60)
      .build();
    other.sign(user);
    const r = await post(app, "/v1/accounts/submit", { transaction: other.toXDR() });
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("stops a client after its daily account opens", async () => {
    const meter = new SponsorMeter({ ...DEFAULT_LIMITS, accountsPerClientPerDay: 1 });
    const { app } = setup({ meter });
    const statuses = [];
    for (let i = 0; i < 2; i++) {
      const user = Keypair.random();
      const { transaction } = (await (await post(app, "/v1/accounts", { account: user.publicKey() })).json()) as {
        transaction: string;
      };
      const tx = TransactionBuilder.fromXDR(transaction, STELLAR.passphrase) as Transaction;
      tx.sign(user);
      statuses.push((await post(app, "/v1/accounts/submit", { transaction: tx.toXDR() })).status);
    }
    expect(statuses).toEqual([200, 429]);
  });
});

describe("mints", () => {
  const user = Keypair.random().publicKey();
  const att = (m: string): IrisMessage => ({ message: m, attestation: "ab".repeat(65), status: "complete" });

  it("waits while Circle has no attestation", async () => {
    const { app } = setup();
    const r = await post(app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user });
    expect(r.status).toBe(202);
  });

  it("checks the message, pays once and refuses a replay", async () => {
    const { app, sent } = setup({ getAttestation: async () => att(message(user)) });
    const body = { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user };
    const r = await post(app, "/v1/mints", body);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: "submitted", hash: "invoke-hash", amount: "2000000" });
    expect(sponsorSigned(sent[0])).toBe(true);
    expect((await post(app, "/v1/mints", body)).status).toBe(409);
  });

  it("refuses a message for another recipient, a tiny amount or a bad hash", async () => {
    const other = Keypair.random().publicKey();
    const wrong = setup({ getAttestation: async () => att(message(other)) });
    const r = await post(wrong.app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user });
    expect(r.status).toBe(422);
    expect(((await r.json()) as { problems: string[] }).problems).toContain("hook recipient differs");

    const tiny = setup({ getAttestation: async () => att(message(user, 10n)) });
    expect(
      (await post(tiny.app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user })).status,
    ).toBe(422);

    const { app } = setup();
    expect((await post(app, "/v1/mints", { source_domain: 99, tx_hash: SOL_SIG, recipient: user })).status).toBe(400);
    expect(
      (await post(app, "/v1/mints", { source_domain: DOMAIN.baseSepolia, tx_hash: SOL_SIG, recipient: user })).status,
    ).toBe(400);
  });

  it("frees the message for a retry when sending fails", async () => {
    let fail = true;
    const { app } = setup({
      getAttestation: async () => att(message(user)),
      sendInvoke: async () => {
        if (fail) throw new Error("rpc down");
        return "invoke-hash";
      },
    });
    const body = { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user };
    expect((await post(app, "/v1/mints", body)).status).toBe(502);
    fail = false;
    expect((await post(app, "/v1/mints", body)).status).toBe(200);
  });

  it("builds the mint again when another sponsor transaction took its sequence number", async () => {
    let stale = 1;
    const sequences: string[] = [];
    const { app } = setup({
      getAttestation: async () => att(message(user)),
      retryPauseMs: 0,
      sendInvoke: async (tx) => {
        sequences.push((tx as Transaction).sequence);
        if (stale-- > 0) throw new StaleSequenceError("taken");
        return "invoke-hash";
      },
    });
    const body = { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user };
    expect((await post(app, "/v1/mints", body)).status).toBe(200);
    expect(sequences).toEqual(["101", "102"]);

    stale = 9;
    const busy = setup({
      getAttestation: async () => att(message(user)),
      retryPauseMs: 0,
      sendInvoke: async () => {
        if (stale-- > 0) throw new StaleSequenceError("taken");
        return "invoke-hash";
      },
    });
    expect((await post(busy.app, "/v1/mints", body)).status).toBe(502);
    expect(stale).toBe(5);
    stale = 0;
    expect((await post(busy.app, "/v1/mints", body)).status).toBe(200);
  });

  it("keeps a late mint and finishes it from the sweep once", async () => {
    let ready = false;
    const pending = memoryPending();
    const { app, sent } = setup({ pending, getAttestation: async () => (ready ? att(message(user)) : null) });
    const body = { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user };
    expect((await post(app, "/v1/mints", body)).status).toBe(202);
    ready = true;
    expect(await (await post(app, "/v1/mints/sweep", {})).json()).toMatchObject({ tried: 1 });
    expect(sent).toHaveLength(1);
    expect(await pending.due(10)).toHaveLength(0);
  });

  it("keeps a mint refused by the hourly limit for the sweep", async () => {
    const pending = memoryPending();
    const meter = new SponsorMeter({
      ...DEFAULT_LIMITS,
      dailyBudgetStroops: 1e12,
      perClientPerHour: 0,
      sweepPerHour: 1,
    });
    const { app, sent } = setup({ pending, meter, getAttestation: async () => att(message(user)) });
    const r = await post(app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user });
    expect(r.status).toBe(429);
    expect(sent).toHaveLength(0);
    expect(await pending.due(10)).toHaveLength(1);
  });

  it("lets the sweep finish mints past a client's hourly limit", async () => {
    const pending = memoryPending();
    const meter = new SponsorMeter({
      ...DEFAULT_LIMITS,
      dailyBudgetStroops: 1e12,
      perClientPerHour: 0,
      sweepPerHour: 1,
    });
    const { app, sent } = setup({ pending, meter, getAttestation: async () => att(message(user)) });
    await post(app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user });
    expect(await (await post(app, "/v1/mints/sweep", {})).json()).toMatchObject({ tried: 1 });
    expect(sent).toHaveLength(1);
    expect(await pending.due(10)).toHaveLength(0);
  });

  it("finishes a waiting burn when someone reads the fees, without waiting for the scheduled job", async () => {
    const pending = memoryPending();
    await pending.add({ sourceDomain: DOMAIN.solana, txHash: SOL_SIG, recipient: user });
    const jobs: Promise<unknown>[] = [];
    const { app, sent } = setup({
      pending,
      getAttestation: async () => att(message(user)),
      background: (w) => jobs.push(w),
    });
    expect((await app.request("/v1/bridge-fees")).status).toBe(200);
    await Promise.all(jobs);
    expect(sent).toHaveLength(1);
    expect(await pending.due(10)).toHaveLength(0);
  });

  it("keeps a burn's tries while Circle has not attested it, and sweeps once per claim", async () => {
    const pending = memoryPending();
    await pending.add({ sourceDomain: DOMAIN.solana, txHash: SOL_SIG, recipient: user });
    let claims = 0;
    const tried = vi.fn(pending.tried);
    const { app } = setup({ pending: { ...pending, tried, claimSweep: async () => claims++ === 0 } });
    expect(await (await post(app, "/v1/mints/sweep", {})).json()).toMatchObject({ tried: 1 });
    expect(await (await post(app, "/v1/mints/sweep", {})).json()).toMatchObject({ tried: 0 });
    expect(tried).not.toHaveBeenCalled();
    expect(await pending.due(10)).toHaveLength(1);
  });

  it("asks the shared limiter before each build", async () => {
    const asked: string[] = [];
    const { app } = setup({
      limiters: (name) => ({ allow: async () => (asked.push(name), false) }),
    });
    const r = await post(app, "/v1/accounts", { account: Keypair.random().publicKey() });
    expect(r.status).toBe(429);
    expect(asked).toEqual(["relayer-builds"]);
  });

  it("refuses a prepared call whose fee is over the cap", async () => {
    const { app, sent } = setup({
      getAttestation: async () => att(message(user)),
      prepare: async (tx) =>
        TransactionBuilder.cloneFrom(tx, { fee: "60000000", networkPassphrase: STELLAR.passphrase }).build(),
    });
    const r = await post(app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user });
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
  });
});

describe("browser access", () => {
  const site = "https://pinkbunny.test";
  it("answers CORS only for listed origins", async () => {
    const { app } = setup({ origins: [site] });
    const pre = (origin: string) => app.request("/v1/accounts", { method: "OPTIONS", headers: { origin } });
    const ok = await pre(site);
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(site);
    expect((await pre("https://evil.test")).status).toBe(403);
    const r = await app.request("/v1/accounts", {
      method: "POST",
      headers: { origin: "https://evil.test", "content-type": "application/json" },
      body: JSON.stringify({ account: Keypair.random().publicKey() }),
    });
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("sponsored payments", () => {
  const anchor = Keypair.random().publicKey();
  const usdc = new Asset("USDC", STELLAR.usdcIssuer);
  const payment = (
    user: Keypair,
    o: { to?: string; asset?: Asset; amount?: string; memo?: Memo; extra?: boolean; sign?: boolean } = {},
  ) => {
    const b = new TransactionBuilder(new Account(user.publicKey(), "5"), {
      fee: BASE_FEE,
      networkPassphrase: STELLAR.passphrase,
    })
      .addOperation(Operation.payment({ destination: o.to ?? anchor, asset: o.asset ?? usdc, amount: o.amount ?? "1" }))
      .addMemo(o.memo ?? Memo.text("abc123"))
      .setTimeout(60);
    if (o.extra) b.addOperation(Operation.payment({ destination: sponsor.publicKey(), asset: usdc, amount: "1" }));
    const tx = b.build();
    if (o.sign !== false) tx.sign(user);
    return tx.toXDR();
  };

  it("fee-bumps a signed USDC payment to a listed payee", async () => {
    const { app, sent } = setup({ payees: [anchor] });
    const r = await post(app, "/v1/payments", { transaction: payment(Keypair.random()) });
    expect(r.status).toBe(200);
    expect(sent[0]).toBeInstanceOf(FeeBumpTransaction);
    const bump = sent[0] as FeeBumpTransaction;
    expect(bump.feeSource).toBe(sponsor.publicKey());
    expect(Number(bump.fee)).toBeLessThanOrEqual(200_000);
  });

  it("refuses anything else", async () => {
    const { app, sent } = setup({ payees: [anchor] });
    const user = Keypair.random();
    const cases = [
      payment(user, { to: Keypair.random().publicKey() }),
      payment(user, { asset: Asset.native() }),
      payment(user, { amount: "5000.0000001" }),
      payment(user, { memo: Memo.none() }),
      payment(user, { extra: true }),
      payment(user, { sign: false }),
      "garbage",
    ];
    for (const transaction of cases) expect((await post(app, "/v1/payments", { transaction })).status).toBe(400);
    expect(sent).toHaveLength(0);
  });
});

describe("p2p escrow calls", () => {
  const contract = "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY";
  const lp = Keypair.random().publicKey();
  const user = Keypair.random();
  const order = { fn: "open", account: user.publicKey(), lp, amount: "2", payout_ref: "ab".repeat(32) };
  const p2p = (over: Partial<RelayerDeps> = {}) =>
    setup({
      escrow: { contract, lps: [lp] },
      loadAccount: async (id) => new Account(id, "41"),
      ...over,
    });

  it("builds an open call the user signs, then fee-bumps it", async () => {
    const { app, sent } = p2p();
    const built = await post(app, "/v1/escrow/build", order);
    expect(built.status).toBe(200);
    const { transaction } = (await built.json()) as { transaction: string };
    const tx = TransactionBuilder.fromXDR(transaction, STELLAR.passphrase) as Transaction;
    expect(tx.source).toBe(user.publicKey());
    tx.sign(user);
    const r = await post(app, "/v1/escrow/submit", { transaction: tx.toXDR() });
    expect(r.status).toBe(200);
    expect(sent[0]).toBeInstanceOf(FeeBumpTransaction);
    const bump = sent[0] as FeeBumpTransaction;
    expect(bump.feeSource).toBe(sponsor.publicKey());
    expect(bump.signatures).toHaveLength(1);
    expect(signedBy(bump.innerTransaction, user.publicKey())).toBe(true);
  });

  it("refuses an LP that is not listed and a bad order id", async () => {
    const { app } = p2p();
    expect((await post(app, "/v1/escrow/build", { ...order, lp: Keypair.random().publicKey() })).status).toBe(400);
    expect(
      (await post(app, "/v1/escrow/build", { fn: "release", account: user.publicKey(), order_id: "x" })).status,
    ).toBe(400);
  });

  it("refuses an unsigned call", async () => {
    const { app, sent } = p2p();
    const { transaction } = (await (await post(app, "/v1/escrow/build", order)).json()) as { transaction: string };
    expect((await post(app, "/v1/escrow/submit", { transaction })).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("is closed when no escrow is configured", async () => {
    const { app } = setup();
    expect((await post(app, "/v1/escrow/build", order)).status).toBe(404);
  });

  it("reports an account that is not open", async () => {
    const { app } = p2p({ loadAccount: async () => null });
    expect((await post(app, "/v1/escrow/build", order)).status).toBe(404);
  });
});

describe("bridge fees", () => {
  it("serves Circle's fast fees from a short cache", async () => {
    let calls = 0;
    const { app } = setup({ getBridgeFees: async () => (calls++, { allowance: 900, fast: { 6: 130 } }) });
    for (let i = 0; i < 3; i++) {
      const r = await app.request("/v1/bridge-fees");
      expect(await r.json()).toEqual({ allowance: 900, fast: { 6: 130 } });
    }
    expect(calls).toBe(1);
  });

  it("reports standard only when no fee source is wired, and 502 when Circle fails", async () => {
    expect(await (await setup().app.request("/v1/bridge-fees")).json()).toEqual({ allowance: 0, fast: {} });
    const down = setup({ getBridgeFees: async () => Promise.reject(new Error("iris 503")) });
    expect((await down.app.request("/v1/bridge-fees")).status).toBe(502);
  });
});

describe("client error reports", () => {
  it("logs a masked line, stores nothing and stops logging past the limit", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { app } = setup();
    const g = Keypair.random().publicKey();
    const send = () =>
      app.request("/v1/client-errors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ stage: "details", wallet: "Varial", message: `token 400 for ${g}` }),
      });
    for (let i = 0; i < 12; i++) expect((await send()).status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(10);
    expect(String(warn.mock.calls[0][0])).toContain("token 400");
    expect(String(warn.mock.calls[0][0])).not.toContain(g);
    warn.mockRestore();
  });
});
