// Matches incoming USDC payments to withdrawals and runs the simulated payout.
import { randomBytes } from "node:crypto";
import { STELLAR } from "@cashout/core/src/constants";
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

export type PayoutResult = "completed" | "ignored" | "mismatch";

export async function processPayment(
  store: Store,
  distributionAccount: string,
  p: IncomingPayment,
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
  await store.put({ ...w, status: "pending_anchor", stellarTxId: p.txHash });
  // Simulated rail: a real anchor would call its bank or mobile-money partner here.
  await store.put({
    ...w,
    status: "completed",
    stellarTxId: p.txHash,
    externalTxId: `SIMULATED-${randomBytes(6).toString("hex")}`,
    completedAt: new Date(now()).toISOString(),
  });
  return "completed";
}
