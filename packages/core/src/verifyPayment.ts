// Merchant side: confirms on Horizon that a Stellar wallet payment paid the order. Bridged mints are Soroban calls and are not covered.
import { STELLAR } from "./constants.js";

type Fetch = typeof fetch;

export interface ExpectedPayment {
  to: string;
  /** USDC with up to 7 decimals, compared exactly. */
  amount: string;
  memo?: string;
}

interface HorizonOp {
  type: string;
  to?: string;
  amount?: string;
  asset_code?: string;
  asset_issuer?: string;
  transaction_successful?: boolean;
}

const seven = (s: string) => {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(s);
  return m ? BigInt(m[1]) * 10_000_000n + BigInt((m[2] ?? "").padEnd(7, "0")) : null;
};
const PAYS = new Set(["payment", "path_payment_strict_receive", "path_payment_strict_send"]);

/** Problems found, or an empty list when the transaction paid the merchant exactly. */
export async function verifyStellarPayment(
  hash: string,
  want: ExpectedPayment,
  horizon: string = STELLAR.horizon,
  f: Fetch = fetch,
): Promise<string[]> {
  if (!/^[0-9a-f]{64}$/.test(hash)) return ["not a transaction hash"];
  const amount = seven(want.amount);
  if (amount === null) return ["bad expected amount"];
  const t = await f(`${horizon}/transactions/${hash}`);
  if (t.status === 404) return ["transaction not found"];
  if (!t.ok) throw new Error(`Horizon ${t.status}`);
  const tx = (await t.json()) as { successful: boolean; memo_type: string; memo?: string };
  const problems: string[] = [];
  if (!tx.successful) problems.push("transaction failed");
  if (want.memo !== undefined && (tx.memo_type !== "text" || tx.memo !== want.memo)) problems.push("memo differs");
  const o = await f(`${horizon}/transactions/${hash}/operations?limit=200`);
  if (!o.ok) throw new Error(`Horizon ${o.status}`);
  const ops = ((await o.json()) as { _embedded: { records: HorizonOp[] } })._embedded.records;
  const paid = ops
    .filter(
      (op) =>
        PAYS.has(op.type) && op.to === want.to && op.asset_code === "USDC" && op.asset_issuer === STELLAR.usdcIssuer,
    )
    .reduce((sum, op) => sum + (seven(op.amount ?? "") ?? 0n), 0n);
  if (paid !== amount) problems.push(`paid ${paid} of ${amount} in 7-decimal USDC units`);
  return problems;
}
