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
import {
  p2pBanks,
  p2pBase,
  p2pCreate,
  p2pInfo,
  p2pLock,
  p2pStatus,
  type Bank,
  type P2pOrder,
  type P2pStatus,
} from "@cashout/core/src/p2pClient";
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

export interface P2pRun {
  order: P2pOrder;
  lock(hash: string): Promise<P2pStatus>;
  status(): Promise<P2pStatus>;
}

/** Signs in to the anchor and opens a P2P order for the escrow to lock. */
export async function startP2p(q: {
  domain: string;
  signer: TxSigner;
  amount: string;
  account: string;
  bankCode?: string;
}): Promise<P2pRun> {
  const toml = await readAnchorToml(q.domain, { allowHttp: isLocal(q.domain) });
  const token = await sep10Token(q.domain, toml, q.signer);
  const base = p2pBase(toml);
  const order = await p2pCreate(base, token, { amount: q.amount, account_number: q.account, bank_code: q.bankCode });
  if (order.amount !== q.amount) throw new AnchorError("the anchor changed the amount");
  return {
    order,
    lock: (hash) => p2pLock(base, token, order.id, hash),
    status: () => p2pStatus(base, token, order.id),
  };
}

/** Whether the anchor's escrow is deployed, and the banks it pays. */
export async function p2pOptions(domain: string): Promise<{ open: boolean; banks: Bank[] }> {
  const base = p2pBase(await readAnchorToml(domain, { allowHttp: isLocal(domain) }));
  const [info, banks] = await Promise.all([p2pInfo(base), p2pBanks(base).catch(() => [])]);
  return { open: !!info.contract, banks };
}
