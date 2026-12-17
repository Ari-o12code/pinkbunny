// Anchor state. In memory for tests and local runs; Postgres when hosted.
export type Status =
  "incomplete" | "pending_user_transfer_start" | "pending_anchor" | "completed" | "refunded" | "expired" | "error";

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
  refundTx?: string;
  p2p?: P2pOrder;
}

/** A signed refund, kept before it is submitted so a retry resends the same one. */
export interface PreparedTx {
  hash: string;
  xdr: string;
  expires: number; // unix seconds; after this the transaction can never land
}

/** USDC sent back to the account it came from. Keyed by the incoming payment, so each is refunded once. */
export interface Refund {
  paymentTx: string;
  withdrawalId?: string;
  to: string;
  amount: string;
  prepared?: PreparedTx;
  refundTx?: string;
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
  /** False if this payment already has a refund. */
  claimRefund(r: Refund): Promise<boolean>;
  refundPrepared(paymentTx: string, tx: PreparedTx): Promise<void>;
  refundSent(paymentTx: string, refundTx: string): Promise<void>;
  /** Claimed refunds whose payment has not gone out yet. */
  openRefunds(): Promise<Refund[]>;
  /** Moves requests nobody paid for, started before `before`, to expired. */
  expireBefore(before: string): Promise<number>;
  /** P2P orders whose escrow may still hold USDC. */
  openP2p(): Promise<Withdrawal[]>;
  /** Withdrawals whose payout failed and still need a decision. */
  failedPayouts(): Promise<Withdrawal[]>;
  /** Horizon paging token of the last payment processed. */
  getCursor(): Promise<string | undefined>;
  setCursor(cursor: string): Promise<void>;
}

const UNPAID = new Set<Status>(["incomplete", "pending_user_transfer_start"]);
const openOrder = (w: Withdrawal) =>
  !!w.p2p?.orderId && w.status !== "refunded" && w.p2p.chain !== "Released" && w.p2p.chain !== "Refunded";

export class MemoryStore implements Store {
  private challenges = new Map<string, number>();
  private rows = new Map<string, Withdrawal>();
  private refunds = new Map<string, Refund>();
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
  async claimRefund(r: Refund) {
    if (this.refunds.has(r.paymentTx)) return false;
    this.refunds.set(r.paymentTx, { ...r });
    return true;
  }
  async refundPrepared(paymentTx: string, tx: PreparedTx) {
    const r = this.refunds.get(paymentTx);
    if (r) r.prepared = { ...tx };
  }
  async refundSent(paymentTx: string, refundTx: string) {
    const r = this.refunds.get(paymentTx);
    if (r) r.refundTx = refundTx;
  }
  async openRefunds() {
    return [...this.refunds.values()].filter((r) => !r.refundTx).map((r) => ({ ...r }));
  }
  async expireBefore(before: string) {
    let n = 0;
    for (const w of this.rows.values())
      if (UNPAID.has(w.status) && !w.p2p?.lockTx && w.startedAt < before) {
        w.status = "expired";
        n++;
      }
    return n;
  }
  async openP2p() {
    return [...this.rows.values()].filter(openOrder).map((w) => ({ ...w }));
  }
  async failedPayouts() {
    return [...this.rows.values()]
      .filter((w) => w.status === "error" && w.stellarTxId && !w.p2p)
      .map((w) => ({ ...w }));
  }
  async getCursor() {
    return this.cursor;
  }
  async setCursor(cursor: string) {
    this.cursor = cursor;
  }
}
