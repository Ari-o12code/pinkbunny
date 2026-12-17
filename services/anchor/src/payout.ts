// Matches incoming USDC payments to withdrawals and pays them out through the rail.
// A payment that can't be paid out goes back to the account that sent it, once.
import { STELLAR } from "@cashout/core/src/constants";
import { simulatedRail, type Rail } from "./rails.js";
import type { PreparedTx, Refund, Store, Withdrawal } from "./store.js";

export interface IncomingPayment {
  txHash: string;
  from: string;
  to: string;
  assetCode: string;
  assetIssuer: string;
  amount: string; // Horizon gives 7 decimals
  memo?: string;
  memoType?: string;
}

/** Pays USDC from the distribution account in two steps, so a retry can resend the same signed payment. */
export interface Payer {
  build(to: string, amount: string, memo: string): Promise<PreparedTx>;
  submit(xdr: string): Promise<void>;
  /** Whether a transaction is on the ledger, failed there, is not there, or can't be told right now. */
  landed(hash: string): Promise<"ok" | "failed" | "missing" | "unknown">;
}

const units = (s: string) => {
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0").slice(0, 7));
};

export type PayoutResult = "completed" | "ignored" | "refunded" | "held";

const refundMemo = (id?: string) => `pinkbunny refund ${(id ?? "").slice(0, 8)}`.trim();

/**
 * Sends one refund. A claim per payment means one refund per payment, and the signed payment is
 * stored before it is submitted, so a retry resends it or replaces it only once it can no longer land.
 */
export async function refund(
  store: Store,
  payer: Payer | undefined,
  r: Refund,
  claimed = false,
  now = () => Date.now(),
): Promise<string | undefined> {
  if (!payer) return undefined;
  if (!claimed && !(await store.claimRefund(r))) return undefined;
  try {
    let tx = r.prepared;
    if (tx) {
      const seen = await payer.landed(tx.hash);
      if (seen === "ok") {
        await store.refundSent(r.paymentTx, tx.hash);
        return tx.hash;
      }
      if (seen === "unknown") return undefined;
      if (seen === "failed" || now() / 1000 > tx.expires + 5) tx = undefined;
    }
    if (!tx) {
      tx = await payer.build(r.to, r.amount, refundMemo(r.withdrawalId));
      await store.refundPrepared(r.paymentTx, tx);
    }
    await payer.submit(tx.xdr);
    await store.refundSent(r.paymentTx, tx.hash);
    return tx.hash;
  } catch (e) {
    console.error(`refund ${r.paymentTx.slice(0, 8)} not confirmed: ${(e as Error).message}`);
    return undefined;
  }
}

/** After a payout error: complete it if the provider sent it, refund if it surely did not, else wait. */
export async function settleFailed(
  store: Store,
  w: Withdrawal,
  rail: Rail,
  send: Payer | undefined,
  now = () => Date.now(),
): Promise<Withdrawal> {
  if (!w.stellarTxId || !w.amountIn) return w;
  const state = rail.sent ? await rail.sent(w).catch(() => "unknown" as const) : "unknown";
  if (state === "sent") {
    const done = { ...w, status: "completed" as const, completedAt: new Date(now()).toISOString() };
    await store.put(done);
    return done;
  }
  if (state === "unknown") return w;
  const tx = await refund(
    store,
    send,
    { paymentTx: w.stellarTxId, withdrawalId: w.id, to: w.account, amount: w.amountIn },
    false,
    now,
  );
  if (!tx) return w;
  const back = { ...w, status: "refunded" as const, refundTx: tx };
  await store.put(back);
  return back;
}

export async function processPayment(
  store: Store,
  distributionAccount: string,
  p: IncomingPayment,
  rail: Rail = simulatedRail,
  now = () => Date.now(),
  send?: Payer,
): Promise<PayoutResult> {
  if (p.to !== distributionAccount || p.from === distributionAccount) return "ignored";
  if (p.memoType !== "text" || !p.memo) return "ignored";
  if (p.assetCode !== "USDC" || p.assetIssuer !== STELLAR.usdcIssuer) return "ignored";
  const w = await store.byMemo(p.memo);
  if (!w || w.stellarTxId === p.txHash) return "ignored";
  const fits =
    w.status === "pending_user_transfer_start" &&
    !!w.amountIn &&
    p.from === w.account &&
    units(p.amount) === units(w.amountIn);
  // Late, repeated, wrong-sender or wrong-amount payments go back to the sender. The request itself is untouched.
  if (!fits) {
    if (!send) return "held";
    const r = { paymentTx: p.txHash, withdrawalId: w.id, to: p.from, amount: p.amount };
    if (!(await store.claimRefund(r))) return "ignored";
    return (await refund(store, send, r, true, now)) ? "refunded" : "held";
  }
  const paying = { ...w, status: "pending_anchor" as const, stellarTxId: p.txHash };
  // Concurrent syncs can see the same payment; only the first claim pays.
  if (!(await store.claim(paying, "pending_user_transfer_start"))) return "ignored";
  let ref: string;
  try {
    ref = await rail.pay(paying);
  } catch (e) {
    console.error(`payout ${w.id} failed: ${(e as Error).message}`);
    const failed = { ...paying, status: "error" as const };
    await store.put(failed);
    const next = await settleFailed(store, failed, rail, send, now);
    return next.status === "refunded" ? "refunded" : next.status === "completed" ? "completed" : "held";
  }
  await store.put({ ...paying, status: "completed", externalTxId: ref, completedAt: new Date(now()).toISOString() });
  return "completed";
}
