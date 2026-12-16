// Matches incoming USDC payments to withdrawals and pays them out through the rail.
import { STELLAR } from "@cashout/core/src/constants";
import { simulatedRail, type Rail } from "./rails.js";
import type { Store } from "./store.js";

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

const units = (s: string) => {
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0").slice(0, 7));
};

export type PayoutResult = "completed" | "ignored" | "mismatch" | "failed";

export async function processPayment(
  store: Store,
  distributionAccount: string,
  p: IncomingPayment,
  rail: Rail = simulatedRail,
  now = () => Date.now(),
): Promise<PayoutResult> {
  if (p.to !== distributionAccount || p.memoType !== "text" || !p.memo) return "ignored";
  if (p.assetCode !== "USDC" || p.assetIssuer !== STELLAR.usdcIssuer) return "ignored";
  const w = await store.byMemo(p.memo);
  if (!w || w.status !== "pending_user_transfer_start" || !w.amountIn) return "ignored";
  if (p.from !== w.account || units(p.amount) !== units(w.amountIn)) {
    await store.put({ ...w, status: "error", stellarTxId: p.txHash });
    return "mismatch";
  }
  const paying = { ...w, status: "pending_anchor" as const, stellarTxId: p.txHash };
  // Concurrent syncs can see the same payment; only the first claim pays.
  if (!(await store.claim(paying, "pending_user_transfer_start"))) return "ignored";
  let ref: string;
  try {
    ref = await rail.pay(paying);
  } catch (e) {
    console.error(`payout ${w.id} failed: ${(e as Error).message}`);
    await store.put({ ...paying, status: "error" });
    return "failed";
  }
  await store.put({ ...paying, status: "completed", externalTxId: ref, completedAt: new Date(now()).toISOString() });
  return "completed";
}
