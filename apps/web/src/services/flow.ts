// Runs one cash-out end to end: wallet, payout details at the anchor, funds onto Stellar, payment, payout.
import type { TxSigner } from "@cashout/core/src/anchor";
import { units6ToString, usdcToUnits6 } from "@cashout/core/src/amount";
import { DOMAIN } from "@cashout/core/src/constants";
import { STANDARD_PLAN, confirmPlan, planBridge, type BridgeFees, type BridgePlan } from "@cashout/core/src/bridgeFee";
import { SERVER_MIN } from "@cashout/core/src/limits";
import { UserError } from "../userError";
import { shortfallError } from "../wallets/shortfall";
import type { BurnStore } from "./pendingBurn";
import type { Payout } from "./memo";
import type { P2pRun, Withdrawal } from "./anchor";
import type { EscrowRequest, P2pStatus } from "@cashout/core/src/p2pClient";

export type StageId = "connect" | "account" | "details" | "send" | "bridge" | "pay" | "lock" | "payout" | "confirm";
export type Status = Record<string, string | undefined>;

export interface BridgeWallet {
  burn(amount: bigint, stellarRecipient: string, plan?: BridgePlan): Promise<string>;
  /** Why the wallet cannot send `amount`, or null when it can. */
  shortfall?(amount: bigint): Promise<string | null>;
}

export interface FlowDeps {
  sourceWallet(chain: string): Promise<BridgeWallet>;
  deviceSigner(): Promise<TxSigner>;
  stellarWallet(): Promise<TxSigner>;
  openAccount(s: TxSigner): Promise<unknown>;
  startWithdrawal(q: {
    domain: string;
    signer: TxSigner;
    amount: string;
    currency: string;
    account: string;
    mobile: boolean;
  }): Promise<Withdrawal>;
  /** Resolves once minted. A burn minted before resolves too. */
  requestMint(q: { source_domain: number; tx_hash: string; recipient: string }): Promise<unknown>;
  /** Circle's current fast fees, or null when they cannot be read. */
  bridgeFees(): Promise<BridgeFees | null>;
  payAnchor(s: TxSigner, p: Payout): Promise<string>;
  payFromWallet(s: TxSigner, p: Payout): Promise<string>;
  startP2p(q: {
    domain: string;
    signer: TxSigner;
    amount: string;
    account: string;
    bankCode?: string;
  }): Promise<P2pRun>;
  escrow(s: TxSigner, policy: { contract: string; lps: string[] }, req: EscrowRequest): Promise<string>;
  /** Makes sure the user's own Stellar wallet holds the USDC, swapping XLM if it falls short. */
  holdUsdc(s: TxSigner, amount: string): Promise<void>;
  /** Why the user's own Stellar wallet cannot cover `amount`, or null when it can. */
  stellarShortfall?(s: TxSigner, amount: string): Promise<string | null>;
  /** USDC held on a Stellar account. */
  usdcHeld(account: string): Promise<number>;
  /** Remembers a burn until it is minted, so a closed tab can finish it. */
  burns?: BurnStore;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface CashOut {
  chain: { id: string; kind: SourceKind };
  anchor: string;
  amount: string;
  currency: string;
  account: string;
  mobile: boolean;
  /** The bridge terms quoted to the user. Circle's fee comes out of `amount` before the payout. */
  plan?: BridgePlan;
  /** What the review said would be burned. The flow stops rather than burn a different amount. */
  expectBurn?: bigint;
  /** A window the caller opened during the click, so the browser lets it through. */
  popup?: { location: { href: string }; close(): void; closed?: boolean } | null;
}

export interface Progress {
  stage(id: StageId): void;
  note(text: string): void;
  detailsUrl(url: string): void;
  /** Resolves when the user says the money arrived. Only the P2P route asks. */
  confirmArrival?(): Promise<void>;
  /** Whether the burn went out as a fast transfer. */
  bridged?(fast: boolean): void;
  /** USDC already on the account covered the cash-out, so nothing crossed chains. */
  held?(): void;
  /** A transaction the money went through, for the receipt. */
  tx?(where: string, hash: string): void;
}

export const SOURCE_DOMAIN: Record<string, number> = {
  solana: DOMAIN.solana,
  base: DOMAIN.baseSepolia,
  ethereum: DOMAIN.ethereumSepolia,
};

/** Where the USDC comes from: another chain, the user's Stellar wallet, or USDC already on the device account. */
export type SourceKind = "bridge" | "native" | "held";

export const stagesFor = (kind: SourceKind, p2p = false): StageId[] => {
  const pay: StageId[] = p2p ? ["lock", "payout", "confirm"] : ["pay", "payout"];
  if (kind === "held") return ["details", ...pay];
  return kind === "native"
    ? ["connect", "details", ...pay]
    : ["connect", "account", "details", "send", "bridge", ...pay];
};

const POLL_MS = 3000;
const DETAILS_WAIT_MS = 15 * 60_000;
const PAYOUT_WAIT_MS = 10 * 60_000;
const ARRIVAL_WAIT_MS = 2 * 60_000;
export const NOT_ARRIVED = "Your USDC is still on its way. It's safe, so try again in a few minutes.";

async function waitFor(
  w: Withdrawal,
  done: (s: Status) => boolean,
  deps: FlowDeps,
  limitMs: number,
  late: string,
): Promise<Status> {
  for (let waited = 0; waited <= limitMs; waited += POLL_MS) {
    const s = await w.status().catch((e: unknown) => {
      // A slow or briefly down anchor is retried; a refusal is not.
      const code = (e as { status?: unknown }).status;
      if (typeof code === "number" && code < 500) throw e;
      return null;
    });
    if (!s) {
      await deps.sleep(POLL_MS);
      continue;
    }
    if (s.status === "error" || s.status === "expired" || s.status === "refunded")
      throw new UserError(
        s.status === "refunded"
          ? "The payout didn't go through, so the USDC went back to the account it came from."
          : "The payout didn't go through.",
      );
    if (done(s)) return s;
    await deps.sleep(POLL_MS);
  }
  throw new UserError(late);
}

/** Anchors may write amounts with seven decimals. CCTP moves six. */
export function toUnits6(amount: string): bigint {
  const [whole, frac = ""] = amount.trim().split(".");
  return usdcToUnits6(frac.replace(/0+$/, "") ? `${whole}.${frac.replace(/0+$/, "")}` : whole);
}

export function payoutFrom(s: Status): Payout {
  const { withdraw_anchor_account: destination, amount_in: amount, withdraw_memo: memo } = s;
  const memoType = (s.withdraw_memo_type ?? "text") as Payout["memoType"];
  if (!destination || !amount || !memo || !["text", "id", "hash"].includes(memoType))
    throw new UserError("The payout partner did not say where to send the USDC");
  return { destination, amount, memo, memoType };
}

/** Connects the wallets and, for a bridged chain, opens the device's sponsored Stellar account. */
export const HELD_SHORT = "Your waiting USDC is less than this amount.";

async function connect(q: CashOut, deps: FlowDeps, on: Progress) {
  if (q.chain.kind === "held") {
    const signer = await deps.deviceSigner();
    if ((await heldUnits(deps, signer.publicKey())) < toUnits6(q.amount)) throw new UserError(HELD_SHORT);
    on.held?.();
    return { source: undefined, signer };
  }
  on.stage("connect");
  const bridge = q.chain.kind === "bridge";
  const source = bridge ? await deps.sourceWallet(q.chain.id) : undefined;
  const own = bridge ? undefined : await deps.stellarWallet();
  const signer = own ?? (await deps.deviceSigner());
  let short: string | null | undefined;
  if (source) {
    const plan = q.plan ?? STANDARD_PLAN;
    const send = burnFor(await heldUnits(deps, signer.publicKey()), toUnits6(netOf(q)), plan.maxFee);
    if (send > 0n) short = await source.shortfall?.(send).catch(() => null);
  } else short = await deps.stellarShortfall?.(own!, q.amount).catch(() => null);
  if (short) throw shortfallError(short);
  if (bridge) {
    on.stage("account");
    await deps.openAccount(signer);
  }
  return { source, signer };
}

/** What reaches Stellar after Circle's fee, as the anchor and escrow expect it. */
export const netOf = (q: CashOut) => {
  const fee = q.chain.kind === "bridge" ? (q.plan ?? STANDARD_PLAN).maxFee : 0n;
  return fee ? units6ToString(toUnits6(q.amount) - fee) : q.amount;
};

/** Re-reads Circle's fees just before the burn. A dearer or missing fast tier falls back to standard. */
export async function burnPlan(deps: Pick<FlowDeps, "bridgeFees">, chain: string, gross: bigint, planned: BridgePlan) {
  if (!planned.fast) return STANDARD_PLAN;
  const fees = await deps.bridgeFees().catch(() => null);
  return confirmPlan(planned, planBridge(fees, SOURCE_DOMAIN[chain], gross));
}

// Burn to Stellar mint in our Dec 2026 testnet runs.
const FAST_TIME: Record<string, string> = {
  solana: "about 15 seconds",
  base: "about 25 seconds",
  ethereum: "under a minute",
};

/** Typical wait from the burn to USDC on Stellar. */
export const bridgeTime = (plan: BridgePlan, chain: string) =>
  plan.fast ? (FAST_TIME[chain] ?? "under a minute") : chain === "solana" ? "under a minute" : "about 20 minutes";

export const bridgeNote = (plan: BridgePlan, chain: string) =>
  plan.fast
    ? `Moving your USDC, ${bridgeTime(plan, chain)}`
    : `Fast transfer is busy, so this takes ${bridgeTime(plan, chain)}`;

/** Moves USDC from the source chain onto the user's Stellar account. `net` is what must arrive. */
async function bridgeIn(
  source: BridgeWallet,
  chain: string,
  net: string,
  planned: BridgePlan,
  signer: TxSigner,
  deps: FlowDeps,
  on: Progress,
  expectBurn?: bigint,
) {
  on.stage("send");
  const account = signer.publicKey();
  const want = toUnits6(net);
  const held = await heldUnits(deps, account);
  const gross = burnFor(held, want, planned.maxFee);
  if (expectBurn !== undefined && gross !== expectBurn) throw new UserError(FUNDS_CHANGED);
  if (gross === 0n) {
    on.note("Using USDC already on your account");
    on.held?.();
    return;
  }
  if (held > 0n) on.note("Topping up your waiting USDC");
  const plan = await burnPlan(deps, chain, gross, planned);
  const burnTx = await source.burn(gross, account, plan);
  deps.burns?.save({ chain, tx: burnTx, account, at: deps.now() });
  on.tx?.(chain, burnTx);
  on.stage("bridge");
  on.bridged?.(plan.fast);
  on.note(bridgeNote(plan, chain));
  await deps.requestMint({ source_domain: SOURCE_DOMAIN[chain], tx_hash: burnTx, recipient: account });
  await arrival(deps, account, want);
  deps.burns?.clear(burnTx);
}

const MIN_BURN = usdcToUnits6(String(SERVER_MIN));

export const FUNDS_CHANGED = "Your waiting USDC changed since you checked. Go back and confirm again.";

/**
 * Where a bridge cash-out's USDC comes from, given what waits on the device account. When the waiting USDC covers
 * the payout, nothing crosses a chain and no Circle fee applies: `use` is paid out of it. Otherwise `use` of it is
 * topped up by a burn of `burn`, Circle's fee included.
 */
export function fundingFor(held: bigint, amount: bigint, maxFee: bigint) {
  const net = amount > maxFee ? amount - maxFee : 0n;
  const burn = burnFor(held, net, maxFee);
  if (burn === 0n) return { use: held < amount ? held : amount, burn };
  const arrives = burn - maxFee;
  return { use: arrives >= net ? 0n : net - arrives, burn };
}

/**
 * What to burn so `want` is on Stellar, counting USDC already there: the gap, at least the relayer's
 * minimum, plus Circle's fee. 0 when nothing needs sending.
 */
export function burnFor(held: bigint, want: bigint, maxFee: bigint): bigint {
  if (held >= want) return 0n;
  const gap = want - held;
  const floor = want < MIN_BURN ? want : MIN_BURN;
  return (gap < floor ? floor : gap) + maxFee;
}

/** Finishes a burn that a closed tab left unminted. Returns its account once minted. */
export async function resumeBurn(deps: Pick<FlowDeps, "burns" | "requestMint">): Promise<string | undefined> {
  const b = deps.burns?.load();
  if (!b) return undefined;
  await deps.requestMint({ source_domain: SOURCE_DOMAIN[b.chain], tx_hash: b.tx, recipient: b.account });
  deps.burns?.clear(b.tx);
  return b.account;
}

const heldUnits = async (deps: FlowDeps, account: string) =>
  BigInt(Math.floor((await deps.usdcHeld(account).catch(() => 0)) * 1e6 + 1e-3));

async function coverFromHeld(deps: FlowDeps, signer: TxSigner, amount: string) {
  if ((await heldUnits(deps, signer.publicKey())) < toUnits6(amount)) throw new UserError(HELD_SHORT);
}

/** The mint is only sent when the relayer answers, so wait until the USDC shows before spending it. */
async function arrival(deps: FlowDeps, account: string, want: bigint) {
  const until = deps.now() + ARRIVAL_WAIT_MS;
  while ((await heldUnits(deps, account)) < want) {
    if (deps.now() > until) throw new UserError(NOT_ARRIVED);
    await deps.sleep(2_000);
  }
}

export async function runCashOut(q: CashOut, deps: FlowDeps, on: Progress): Promise<Status> {
  const { source, signer } = await connect(q, deps, on);

  on.stage("details");
  const w = await deps.startWithdrawal({
    domain: q.anchor,
    signer,
    amount: netOf(q),
    currency: q.currency,
    account: q.account,
    mobile: q.mobile,
  });
  if (q.popup && !q.popup.closed) q.popup.location.href = w.url;
  else on.detailsUrl(w.url);
  on.note("Complete the payout form in the new window");
  const ready = await waitFor(
    w,
    (s) => s.status === "pending_user_transfer_start",
    deps,
    DETAILS_WAIT_MS,
    "The payout details weren't finished in time. Try again.",
  );
  q.popup?.close();
  const payout = payoutFrom(ready);

  let hash: string;
  if (source || q.chain.kind === "held") {
    if (source)
      await bridgeIn(source, q.chain.id, payout.amount, q.plan ?? STANDARD_PLAN, signer, deps, on, q.expectBurn);
    else await coverFromHeld(deps, signer, payout.amount);
    on.stage("pay");
    hash = await deps.payAnchor(signer, payout);
  } else {
    on.stage("pay");
    hash = await deps.payFromWallet(signer, payout);
  }
  on.tx?.("stellar", hash);
  on.note("Paid on Stellar");

  on.stage("payout");
  return waitFor(
    w,
    (s) => s.status === "completed",
    deps,
    PAYOUT_WAIT_MS,
    "The payout is taking longer than usual. Check your bank shortly.",
  );
}

const P2P_MARGIN_MS = 5 * 60_000;

async function p2pWait(
  run: P2pRun,
  done: (s: P2pStatus) => boolean,
  deps: FlowDeps,
  untilMs: number,
): Promise<P2pStatus | null> {
  while (deps.now() < untilMs) {
    const s = await run.status();
    if (s.status === "error")
      throw new UserError("The escrow order stopped. Your USDC stays locked until it can be refunded.");
    if (done(s)) return s;
    await deps.sleep(POLL_MS);
  }
  return null;
}

/** P2P cash-out: lock USDC in the escrow, a liquidity provider pays the bank, the user confirms and releases it. */
export async function runP2p(q: CashOut & { bankCode?: string }, deps: FlowDeps, on: Progress): Promise<P2pStatus> {
  if (!on.confirmArrival) throw new Error("This route needs a confirm step");
  const { source, signer } = await connect(q, deps, on);

  on.stage("details");
  const run = await deps.startP2p({
    domain: q.anchor,
    signer,
    amount: netOf(q),
    account: q.account,
    bankCode: q.bankCode,
  });
  const { order } = run;
  if (source) await bridgeIn(source, q.chain.id, order.amount, q.plan ?? STANDARD_PLAN, signer, deps, on, q.expectBurn);
  else if (q.chain.kind === "held") await coverFromHeld(deps, signer, order.amount);
  else await deps.holdUsdc(signer, order.amount);

  on.stage("lock");
  const policy = { contract: order.contract, lps: [order.lp] };
  const lockTx = await deps.escrow(signer, policy, {
    fn: "open",
    lp: order.lp,
    amount: order.amount,
    payout_ref: order.payout_ref,
  });
  const locked = await run.lock(lockTx);

  on.stage("payout");
  on.note("Waiting for the provider to pay you");
  const deadlineMs = (locked.deadline ?? 0) * 1000 || deps.now() + 3600_000;
  const paid = await p2pWait(run, (s) => s.status === "completed" || s.chain_state === "Refunded", deps, deadlineMs);
  if (!paid || paid.chain_state === "Refunded") {
    const id = paid?.order_id ?? (await run.status()).order_id;
    if (!paid && id) await deps.escrow(signer, policy, { fn: "refund", order_id: id });
    throw new UserError("The liquidity provider did not pay in time, so your USDC went back to your Stellar account.");
  }

  on.stage("confirm");
  on.note("Check your bank. Confirm only once the money is there.");
  await on.confirmArrival();
  await deps.escrow(signer, policy, { fn: "release", order_id: paid.order_id! });
  const released = await p2pWait(run, (s) => s.chain_state === "Released", deps, deps.now() + P2P_MARGIN_MS);
  if (!released) throw new UserError("The release was sent but has not shown on Stellar yet");
  return released;
}
