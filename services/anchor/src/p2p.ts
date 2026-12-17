// P2P cash-out: the user locks USDC in the escrow, the LP pays the bank, then marks the order paid on chain.
import { createHash } from "node:crypto";
import type { Rail } from "./rails.js";
import type { ChainState, Store, Withdrawal } from "./store.js";

export interface ChainOrder {
  user: string;
  lp: string;
  amount: bigint; // USDC base units, 7 decimals
  payoutRef: string; // hex
  deadline: number; // unix seconds
  state: ChainState;
}

export interface EscrowChain {
  contract: string;
  lp: string;
  /** Id an open call returned, "pending" while unconfirmed, or null if it failed or was not an open for this LP. */
  openedOrder(txHash: string): Promise<bigint | "pending" | null>;
  order(id: bigint): Promise<ChainOrder | null>;
  markPaid(id: bigint): Promise<string>;
  /** Sends a Locked order past its deadline back to the user. Anyone may call it on chain. */
  refund?(id: bigint): Promise<string>;
}

// The LP pays only when the order has this long left, so mark_paid lands before a refund opens.
export const PAY_MARGIN_SECS = 600;

export const payoutRefFor = (id: string, bankCode: string | undefined, account: string) =>
  createHash("sha256")
    .update(`${id}:${bankCode ?? ""}:${account}`)
    .digest("hex");

const units = (s: string) => {
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0").slice(0, 7));
};

interface Deps {
  store: Store;
  rail: Rail;
  chain: EscrowChain;
  now?: () => number;
}

/** Moves one P2P order forward from what the chain shows. Safe to call on every status read. */
export async function settleP2p(w: Withdrawal, d: Deps): Promise<Withdrawal> {
  const now = d.now ?? (() => Date.now());
  const save = async (next: Withdrawal) => (await d.store.put(next), next);
  if (!w.p2p) return w;

  if (w.status === "pending_user_transfer_start" && !w.p2p.orderId) {
    if (!w.p2p.lockTx) return w;
    const r = await d.chain.openedOrder(w.p2p.lockTx);
    if (r === "pending") return w;
    if (r === null) return save({ ...w, status: "error" });
    w = await save({ ...w, p2p: { ...w.p2p, orderId: r.toString() } });
  }
  const p = w.p2p!;
  if (!p.orderId) return w;
  const id = BigInt(p.orderId);
  const o = await d.chain.order(id);
  if (!o) return w;

  if (w.status === "pending_user_transfer_start") {
    if (o.state !== "Locked") return save({ ...w, status: "error", p2p: { ...p, chain: o.state } });
    const matches =
      o.user === w.account &&
      o.lp === d.chain.lp &&
      o.amount === units(w.amountIn ?? "0") &&
      o.payoutRef === p.payoutRef;
    if (!matches) return save({ ...w, status: "error" });
    // Too close to the deadline: no payout, so the user's refund can never meet a sent payment.
    if (o.deadline - now() / 1000 < PAY_MARGIN_SECS)
      return save({ ...w, status: "error", p2p: { ...p, chain: o.state } });
    const paying: Withdrawal = { ...w, status: "pending_anchor", p2p: { ...p, deadline: o.deadline, chain: "Locked" } };
    if (!(await d.store.claim(paying, "pending_user_transfer_start"))) return (await d.store.get(w.id)) ?? w;
    let ref: string;
    try {
      ref = await d.rail.pay(paying);
    } catch (e) {
      console.error(`p2p payout ${w.id} failed: ${(e as Error).message}`);
      return save({ ...paying, status: "error" });
    }
    const paid: Withdrawal = {
      ...paying,
      status: "completed",
      externalTxId: ref,
      completedAt: new Date(now()).toISOString(),
    };
    return save({ ...paid, p2p: await markPaid(paid.p2p!, id, d.chain) });
  }

  if (w.status === "completed" && !p.markTx && o.state === "Locked")
    return save({ ...w, p2p: await markPaid(p, id, d.chain) });
  if (o.state !== p.chain) return save({ ...w, p2p: { ...p, chain: o.state } });
  return w;
}

async function markPaid(p: NonNullable<Withdrawal["p2p"]>, id: bigint, chain: EscrowChain) {
  try {
    return { ...p, markTx: await chain.markPaid(id), chain: "Paid" as const };
  } catch (e) {
    console.error(`mark_paid ${id} failed: ${(e as Error).message}`);
    return p;
  }
}
