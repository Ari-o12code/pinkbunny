// Runs one cash-out end to end: wallet, payout details at the anchor, funds onto Stellar, payment, payout.
import type { TxSigner } from "@cashout/core/src/anchor";
import { usdcToUnits6 } from "@cashout/core/src/amount";
import { DOMAIN } from "@cashout/core/src/constants";
import type { Payout } from "./memo";
import type { Withdrawal } from "./anchor";

export type StageId = "connect" | "account" | "details" | "send" | "bridge" | "pay" | "payout";
export type Status = Record<string, string | undefined>;

export interface BridgeWallet {
  burn(amount: bigint, stellarRecipient: string): Promise<string>;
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
  requestMint(q: { source_domain: number; tx_hash: string; recipient: string }): Promise<unknown>;
  payAnchor(s: TxSigner, p: Payout): Promise<string>;
  payFromWallet(s: TxSigner, p: Payout): Promise<string>;
  sleep(ms: number): Promise<void>;
}

export interface CashOut {
  chain: { id: string; kind: "bridge" | "native" };
  anchor: string;
  amount: string;
  currency: string;
  account: string;
  mobile: boolean;
  /** A window the caller opened during the click, so the browser lets it through. */
  popup?: { location: { href: string }; close(): void; closed?: boolean } | null;
}

export interface Progress {
  stage(id: StageId): void;
  note(text: string): void;
  detailsUrl(url: string): void;
}

export const SOURCE_DOMAIN: Record<string, number> = {
  solana: DOMAIN.solana,
  base: DOMAIN.baseSepolia,
  ethereum: DOMAIN.ethereumSepolia,
};

export const stagesFor = (kind: "bridge" | "native"): StageId[] =>
  kind === "native"
    ? ["connect", "details", "pay", "payout"]
    : ["connect", "account", "details", "send", "bridge", "pay", "payout"];

const POLL_MS = 3000;
const DETAILS_WAIT_MS = 15 * 60_000;
const PAYOUT_WAIT_MS = 10 * 60_000;

async function waitFor(
  w: Withdrawal,
  done: (s: Status) => boolean,
  deps: FlowDeps,
  limitMs: number,
  what: string,
): Promise<Status> {
  for (let waited = 0; waited <= limitMs; waited += POLL_MS) {
    const s = await w.status();
    if (s.status === "error" || s.status === "expired" || s.status === "refunded")
      throw new Error(`The payout partner stopped the withdrawal (${s.status})`);
    if (done(s)) return s;
    await deps.sleep(POLL_MS);
  }
  throw new Error(`Timed out waiting for ${what}`);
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
    throw new Error("The payout partner did not say where to send the USDC");
  return { destination, amount, memo, memoType };
}

export async function runCashOut(q: CashOut, deps: FlowDeps, on: Progress): Promise<Status> {
  on.stage("connect");
  const bridge = q.chain.kind === "bridge";
  const source = bridge ? await deps.sourceWallet(q.chain.id) : undefined;
  const signer = bridge ? await deps.deviceSigner() : await deps.stellarWallet();

  if (bridge) {
    on.stage("account");
    await deps.openAccount(signer);
  }

  on.stage("details");
  const w = await deps.startWithdrawal({
    domain: q.anchor,
    signer,
    amount: q.amount,
    currency: q.currency,
    account: q.account,
    mobile: q.mobile,
  });
  if (q.popup && !q.popup.closed) q.popup.location.href = w.url;
  else on.detailsUrl(w.url);
  on.note("Finish the payout details in the window that opened");
  const ready = await waitFor(
    w,
    (s) => s.status === "pending_user_transfer_start",
    deps,
    DETAILS_WAIT_MS,
    "the payout details",
  );
  q.popup?.close();
  const payout = payoutFrom(ready);

  let hash: string;
  if (source) {
    on.stage("send");
    const burnTx = await source.burn(toUnits6(payout.amount), signer.publicKey());
    on.stage("bridge");
    on.note("Circle confirms the transfer, which takes a few minutes on testnet");
    await deps.requestMint({
      source_domain: SOURCE_DOMAIN[q.chain.id],
      tx_hash: burnTx,
      recipient: signer.publicKey(),
    });
    on.stage("pay");
    hash = await deps.payAnchor(signer, payout);
  } else {
    on.stage("pay");
    hash = await deps.payFromWallet(signer, payout);
  }
  on.note(`Stellar payment ${hash.slice(0, 8)}… sent`);

  on.stage("payout");
  return waitFor(w, (s) => s.status === "completed", deps, PAYOUT_WAIT_MS, "the payout");
}
