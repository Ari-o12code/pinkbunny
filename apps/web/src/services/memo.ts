import { Memo } from "@stellar/stellar-sdk";

// Where to send USDC for a withdrawal, as the anchor gives it.
export interface Payout {
  destination: string;
  amount: string; // USDC
  memo: string;
  memoType: "text" | "id" | "hash";
}

export const memoFor = (p: Payout) =>
  p.memoType === "id" ? Memo.id(p.memo) : p.memoType === "hash" ? Memo.hash(p.memo) : Memo.text(p.memo);
