// Watches payments to the distribution account and hands each one to processPayment.
import type { Horizon } from "@stellar/stellar-sdk";
import { processPayment, type IncomingPayment, type Payer } from "./payout.js";
import type { Rail } from "./rails.js";
import type { Store } from "./store.js";

export interface PaymentRecord {
  type: string;
  transaction_successful?: boolean;
  transaction_hash: string;
  from?: string;
  to?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  amount?: string;
  transaction_attr?: { memo?: string; memo_type?: string };
}

// Swaps count by the asset and amount that arrive. Account merges are ignored.
const PAYMENTS = new Set(["payment", "path_payment_strict_receive", "path_payment_strict_send"]);

export function toIncoming(r: PaymentRecord): IncomingPayment | null {
  if (!PAYMENTS.has(r.type) || r.transaction_successful === false) return null;
  if (!r.from || !r.to || !r.amount || !r.asset_code || !r.asset_issuer) return null;
  return {
    txHash: r.transaction_hash,
    from: r.from,
    to: r.to,
    assetCode: r.asset_code,
    assetIssuer: r.asset_issuer,
    amount: r.amount,
    memo: r.transaction_attr?.memo,
    memoType: r.transaction_attr?.memo_type,
  };
}

export function watchPayments(
  horizon: Horizon.Server,
  store: Store,
  account: string,
  rail?: Rail,
  send?: Payer,
  log = console.log,
) {
  return horizon
    .payments()
    .forAccount(account)
    .join("transactions")
    .cursor("now")
    .stream({
      onmessage: async (r) => {
        const p = toIncoming(r as unknown as PaymentRecord);
        if (!p) return;
        const result = await processPayment(store, account, p, rail, undefined, send);
        if (result !== "ignored") log(`payment ${p.txHash.slice(0, 8)} ${result}`);
      },
      onerror: () => log("payment stream error, retrying"),
    });
}
