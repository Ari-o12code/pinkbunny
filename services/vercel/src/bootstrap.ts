// Testnet only: funds the sponsor and the anchor's distribution account, and adds the USDC trustline.
// Runs on cold start, so the service recovers by itself after a testnet reset.
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  NotFoundError,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";

const FRIENDBOT = "https://friendbot.stellar.org";

async function load(horizon: Horizon.Server, id: string) {
  try {
    return await horizon.loadAccount(id);
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    throw e;
  }
}

async function fund(horizon: Horizon.Server, id: string, get: typeof fetch) {
  const existing = await load(horizon, id);
  if (existing) return existing;
  const r = await get(`${FRIENDBOT}/?addr=${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error(`friendbot ${r.status}`);
  return horizon.loadAccount(id);
}

export async function bootstrapTestnet(
  horizon: Horizon.Server,
  sponsor: string,
  distribution: Keypair,
  get: typeof fetch = fetch,
) {
  if (STELLAR.passphrase !== Networks.TESTNET) return;
  await fund(horizon, sponsor, get);
  const account = await fund(horizon, distribution.publicKey(), get);
  const usdc = new Asset("USDC", STELLAR.usdcIssuer);
  const trusted = account.balances.some(
    (b) => "asset_code" in b && b.asset_code === usdc.code && b.asset_issuer === usdc.issuer,
  );
  if (trusted) return;
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .setTimeout(60)
    .build();
  tx.sign(distribution);
  await horizon.submitTransaction(tx);
}
