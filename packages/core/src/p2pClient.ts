// Client for the anchor's P2P orders and the relayer's escrow calls. The device checks each call before it signs.
import { FeeBumpTransaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { AnchorError, type AnchorToml, type TxSigner } from "./anchor.js";
import { STELLAR } from "./constants.js";
import { checkEscrowCall, usdcUnits7 } from "./escrow.js";

type Fetch = typeof fetch;

export interface P2pInfo {
  contract: string | null;
  lp: string;
  fee_bps: number;
  timeout_secs: number;
  min_amount: number;
  max_amount: number;
}

export interface P2pOrder {
  id: string;
  contract: string;
  lp: string;
  amount: string;
  payout_ref: string;
}

export interface P2pStatus {
  id: string;
  status: string;
  amount_in?: string;
  amount_out?: string;
  order_id?: string;
  chain_state?: string;
  deadline?: number;
  external_transaction_id?: string;
  message?: string;
}

export interface Bank {
  code: string;
  name: string;
}

/** The anchor serves P2P next to its SEP-24 server. */
export function p2pBase(toml: AnchorToml): string {
  if (!toml.sep24?.endsWith("/sep24")) throw new AnchorError("this anchor has no P2P orders");
  return toml.sep24.slice(0, -"/sep24".length);
}

async function call<T>(f: Fetch, url: string, init: RequestInit = {}): Promise<T> {
  const r = await f(url, init);
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new AnchorError(body.error ?? `HTTP ${r.status}`, r.status);
  return body;
}
const auth = (token: string, body?: unknown): RequestInit => ({
  method: body === undefined ? "GET" : "POST",
  headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const p2pInfo = (base: string, f: Fetch = fetch) => call<P2pInfo>(f, `${base}/p2p/info`);
export const p2pBanks = (base: string, f: Fetch = fetch) => call<Bank[]>(f, `${base}/p2p/banks`);

export const p2pCreate = (
  base: string,
  token: string,
  q: { amount: string; account_number: string; bank_code?: string },
  f: Fetch = fetch,
) => call<P2pOrder>(f, `${base}/p2p/orders`, auth(token, q));

export const p2pLock = (base: string, token: string, id: string, hash: string, f: Fetch = fetch) =>
  call<P2pStatus>(f, `${base}/p2p/orders/${encodeURIComponent(id)}/lock`, auth(token, { hash }));

export const p2pStatus = (base: string, token: string, id: string, f: Fetch = fetch) =>
  call<P2pStatus>(f, `${base}/p2p/orders/${encodeURIComponent(id)}`, auth(token));

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export type EscrowRequest =
  { fn: "open"; lp: string; amount: string; payout_ref: string } | { fn: "release" | "refund"; order_id: string };

/** Builds an escrow call at the relayer, checks it, signs it on the device, and has the relayer pay the fee. */
export async function escrowCall(
  signer: TxSigner,
  relayer: string,
  policy: { contract: string; lps: string[] },
  req: EscrowRequest,
  f: Fetch = fetch,
): Promise<string> {
  const post = (path: string, body: unknown) =>
    call<Record<string, string>>(f, `${relayer}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const built = await post("/v1/escrow/build", { ...req, account: signer.publicKey() });
  if (built.network_passphrase !== STELLAR.passphrase) throw new AnchorError("relayer is on another network");
  const tx = TransactionBuilder.fromXDR(built.transaction, STELLAR.passphrase);
  if (tx instanceof FeeBumpTransaction) throw new AnchorError("unexpected transaction");
  const got = checkEscrowCall(tx, { contract: policy.contract, lps: new Set(policy.lps), sponsor: "" });
  const same =
    got.user === signer.publicKey() &&
    got.fn === req.fn &&
    (req.fn === "open"
      ? got.open?.lp === req.lp &&
        got.open.amount === usdcUnits7(req.amount) &&
        hex(got.open.payoutRef) === req.payout_ref
      : got.id?.toString() === req.order_id);
  if (!same) throw new AnchorError("the relayer built a different call");
  await signer.signTx(tx);
  return (await post("/v1/escrow/submit", { transaction: tx.toXDR() })).hash;
}
