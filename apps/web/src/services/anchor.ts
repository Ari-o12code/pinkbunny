// Starts a SEP-24 withdrawal with the payout details the user already entered.
import {
  AnchorError,
  readAnchorToml,
  sep10Token,
  sep24Transaction,
  sep24Withdraw,
  type AnchorToml,
  type TxSigner,
} from "@cashout/core/src/anchor";
import { isLocal } from "./config";

export interface Withdrawal {
  id: string;
  url: string;
  status: () => Promise<Record<string, string | undefined>>;
}

export async function startWithdrawal(q: {
  domain: string;
  signer: TxSigner;
  amount: string;
  currency: string;
  account: string;
  mobile: boolean;
}): Promise<Withdrawal> {
  const toml: AnchorToml = await readAnchorToml(q.domain, { allowHttp: isLocal(q.domain) });
  const token = await sep10Token(q.domain, toml, q.signer);
  const extra: Record<string, string> =
    q.currency === "USD"
      ? {}
      : { destination_asset: `iso4217:${q.currency}`, [q.mobile ? "mobile_number" : "bank_account_number"]: q.account };
  const r = await sep24Withdraw(toml, token, { asset: "USDC", account: q.signer.publicKey(), amount: q.amount, extra });
  const { id, url } = r.body as { id?: string; url?: string };
  if (r.status !== 200 || !id || !url) throw new AnchorError(`withdrawal not started (${r.status})`, r.status);
  if (new URL(url).protocol !== "https:" && !isLocal(new URL(url).host))
    throw new AnchorError("insecure interactive URL");
  return { id, url, status: () => sep24Transaction(toml, token, id) };
}
