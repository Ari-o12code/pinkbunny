// Client for the fee relayer. The device checks every transaction before it signs.
import { FeeBumpTransaction, TransactionBuilder } from "@stellar/stellar-sdk";
import type { TxSigner } from "@cashout/core/src/anchor";
import { STELLAR } from "@cashout/core/src/constants";
import { checkSponsoredAccountTx } from "@cashout/core/src/sponsorPolicy";
import { RELAYER_URL } from "./config";

export class RelayerError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

type Fetch = typeof fetch;
const post = (f: Fetch, url: string, body: unknown) =>
  f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const reason = async (r: Response) =>
  ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`;

/** Opens the user's sponsored Stellar account with a USDC trustline, or reports that it already exists. */
export async function openAccount(
  signer: TxSigner,
  base = RELAYER_URL,
  f: Fetch = fetch,
): Promise<"opened" | "exists"> {
  const built = await post(f, `${base}/v1/accounts`, { account: signer.publicKey() });
  if (built.status === 409) return "exists";
  if (!built.ok) throw new RelayerError(await reason(built), built.status);
  const { transaction, network_passphrase } = (await built.json()) as {
    transaction: string;
    network_passphrase: string;
  };
  if (network_passphrase !== STELLAR.passphrase) throw new RelayerError("relayer is on another network");
  const tx = TransactionBuilder.fromXDR(transaction, STELLAR.passphrase);
  if (tx instanceof FeeBumpTransaction) throw new RelayerError("unexpected transaction");
  if (checkSponsoredAccountTx(tx, tx.source) !== signer.publicKey())
    throw new RelayerError("transaction is for another account");
  await signer.signTx(tx);
  const sent = await post(f, `${base}/v1/accounts/submit`, { transaction: tx.toXDR() });
  if (!sent.ok) throw new RelayerError(await reason(sent), sent.status);
  return "opened";
}

export interface MintRequest {
  source_domain: number;
  tx_hash: string;
  recipient: string;
}

/** Asks the relayer to mint on Stellar once Circle attests the burn. Waits while the attestation is pending. */
export async function requestMint(
  q: MintRequest,
  opts: { base?: string; fetch?: Fetch; tries?: number; waitMs?: number; onWait?: () => void } = {},
): Promise<{ hash: string; amount: string }> {
  const { base = RELAYER_URL, fetch: f = fetch, tries = 60, waitMs = 10_000 } = opts;
  for (let i = 0; i < tries; i++) {
    const r = await post(f, `${base}/v1/mints`, q);
    if (r.status === 202) {
      opts.onWait?.();
      await new Promise((ok) => setTimeout(ok, waitMs));
      continue;
    }
    if (!r.ok) throw new RelayerError(await reason(r), r.status);
    return (await r.json()) as { hash: string; amount: string };
  }
  throw new RelayerError("Circle has not confirmed the transfer yet");
}
