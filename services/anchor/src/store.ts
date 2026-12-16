// Anchor state. In memory for tests and local runs; Postgres when hosted.
export type Status = "incomplete" | "pending_user_transfer_start" | "pending_anchor" | "completed" | "error";

export interface Withdrawal {
  id: string;
  account: string; // Stellar account that signed in
  status: Status;
  amountIn?: string; // USDC, 7 decimals as a string
  currency?: string;
  payoutAccount?: string; // normalized, never logged
  bankCode?: string;
  memo: string;
  interactiveTokenHash: string;
  interactiveExpires: number;
  startedAt: string;
  completedAt?: string;
  stellarTxId?: string;
  externalTxId?: string;
  p2p?: P2pOrder;
}

export type ChainState = "Locked" | "Paid" | "Released" | "Refunded";

/** A P2P cash-out: the user locks USDC in the escrow, the LP pays the bank and marks the order paid. */
export interface P2pOrder {
  payoutRef: string; // sha256 of the payout details, hex
  lockTx?: string; // hash of the user's open call
  orderId?: string; // escrow order id
  deadline?: number; // unix seconds
  markTx?: string;
  chain?: ChainState;
}

export interface Store {
  /** False if this challenge was already exchanged for a token. */
  useChallenge(hash: string, expires: number): Promise<boolean>;
  put(w: Withdrawal): Promise<void>;
  /** Writes w only if the stored row still has status from, so a payment is paid out once. */
  claim(w: Withdrawal, from: Status): Promise<boolean>;
  get(id: string): Promise<Withdrawal | undefined>;
  byAccount(account: string): Promise<Withdrawal[]>;
  byMemo(memo: string): Promise<Withdrawal | undefined>;
  /** Horizon paging token of the last payment processed. */
  getCursor(): Promise<string | undefined>;
  setCursor(cursor: string): Promise<void>;
}

export class MemoryStore implements Store {
  private challenges = new Map<string, number>();
  private rows = new Map<string, Withdrawal>();
  private cursor?: string;

  async useChallenge(hash: string, expires: number) {
    const now = Date.now();
    for (const [k, exp] of this.challenges) if (exp < now) this.challenges.delete(k);
    if (this.challenges.has(hash)) return false;
    this.challenges.set(hash, expires);
    return true;
  }
  async put(w: Withdrawal) {
    this.rows.set(w.id, { ...w });
  }
  async claim(w: Withdrawal, from: Status) {
    if (this.rows.get(w.id)?.status !== from) return false;
    this.rows.set(w.id, { ...w });
    return true;
  }
  async get(id: string) {
    const w = this.rows.get(id);
    return w && { ...w };
  }
  async byAccount(account: string) {
    return [...this.rows.values()].filter((w) => w.account === account).map((w) => ({ ...w }));
  }
  async byMemo(memo: string) {
    const w = [...this.rows.values()].find((r) => r.memo === memo);
    return w && { ...w };
  }
  async getCursor() {
    return this.cursor;
  }
  async setCursor(cursor: string) {
    this.cursor = cursor;
  }
}
