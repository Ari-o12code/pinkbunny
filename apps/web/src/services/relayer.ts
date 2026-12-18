// Client for the fee relayer. The device checks every transaction before it signs.
import { Account, BASE_FEE, FeeBumpTransaction, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import type { TxSigner } from "@cashout/core/src/anchor";
import { STELLAR } from "@cashout/core/src/constants";
import type { BridgeFees } from "@cashout/core/src/bridgeFee";
import { checkSponsoredAccountTx } from "@cashout/core/src/sponsorPolicy";
import { testnetUsdc } from "@cashout/core/src/sponsor";
import { RELAYER_URL } from "./config";
import { memoFor, type Payout } from "./memo";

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
  tries = 3,
): Promise<"opened" | "exists"> {
  for (let i = 1; ; i++) {
    const built = await post(f, `${base}/v1/accounts`, { account: signer.publicKey() });
    if (built.status === 409) return i === 1 ? "exists" : "opened";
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
    if (sent.ok) return "opened";
    // Two openings at once can share the sponsor's sequence number, so the loser builds again.
    if (sent.status < 500 || i >= tries) throw new RelayerError(await reason(sent), sent.status);
  }
}

/** Circle's fast-transfer fees through the relayer. Null means quote a standard transfer. */
export async function bridgeFees(base = RELAYER_URL, f: Fetch = fetch): Promise<BridgeFees | null> {
  try {
    const r = await f(`${base}/v1/bridge-fees`);
    if (!r.ok) return null;
    const d = (await r.json()) as Partial<BridgeFees>;
    if (typeof d.allowance !== "number" || typeof d.fast !== "object" || !d.fast) return null;
    const fast: BridgeFees["fast"] = {};
    for (const [k, v] of Object.entries(d.fast))
      if (Number.isInteger(v) && v! >= 0 && v! <= 10_000) fast[Number(k)] = v;
    return { allowance: d.allowance, fast };
  } catch {
    return null;
  }
}

export interface MintRequest {
  source_domain: number;
  tx_hash: string;
  recipient: string;
}

export const ALREADY_MINTED = "already relayed";

/**
 * Asks the relayer to mint on Stellar once Circle attests the burn. Waits while the attestation is pending.
 * Returns null when this burn was minted before.
 */
export async function requestMint(
  q: MintRequest,
  opts: { base?: string; fetch?: Fetch; tries?: number; waitMs?: number; onWait?: () => void } = {},
): Promise<{ hash: string; amount: string } | null> {
  const { base = RELAYER_URL, fetch: f = fetch, tries = 60, waitMs = 10_000 } = opts;
  for (let i = 0; i < tries; i++) {
    const r = await post(f, `${base}/v1/mints`, q);
    if (r.status === 202) {
      opts.onWait?.();
      await new Promise((ok) => setTimeout(ok, waitMs));
      continue;
    }
    if (!r.ok) {
      const why = await reason(r);
      if (r.status === 409 && why === ALREADY_MINTED) return null;
      throw new RelayerError(why, r.status);
    }
    return (await r.json()) as { hash: string; amount: string };
  }
  throw new RelayerError("Circle has not confirmed the transfer yet");
}

/** Pays the payout partner in USDC from the user's account. The relayer covers the fee. */
export async function payAnchor(
  signer: TxSigner,
  p: Payout,
  opts: { base?: string; horizon?: string; fetch?: Fetch } = {},
): Promise<string> {
  const { base = RELAYER_URL, horizon = STELLAR.horizon, fetch: f = fetch } = opts;
  const acct = await f(`${horizon}/accounts/${signer.publicKey()}`);
  if (!acct.ok) throw new RelayerError("your Stellar account is not open yet", acct.status);
  const { sequence } = (await acct.json()) as { sequence: string };
  const tx = new TransactionBuilder(new Account(signer.publicKey(), sequence), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(Operation.payment({ destination: p.destination, asset: testnetUsdc(), amount: p.amount }))
    .addMemo(memoFor(p))
    .setTimeout(120)
    .build();
  await signer.signTx(tx);
  const r = await post(f, `${base}/v1/payments`, { transaction: tx.toXDR() });
  if (!r.ok) throw new RelayerError(await reason(r), r.status);
  return ((await r.json()) as { hash: string }).hash;
}
