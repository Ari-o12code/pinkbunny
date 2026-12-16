// Pays the payout partner straight from the user's own Stellar wallet, swapping XLM if they hold no USDC.
import { Account, Asset, BASE_FEE, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import type { TxSigner } from "@cashout/core/src/anchor";
import { STELLAR } from "@cashout/core/src/constants";
import { testnetUsdc } from "@cashout/core/src/sponsor";
import { xlmToUsdcOp } from "@cashout/core/src/stellarSource";
import { memoFor, type Payout } from "./memo";

type Fetch = typeof fetch;

const SLIPPAGE = 1.02;

export async function usdcBalance(account: string, horizon = STELLAR.horizon, f: Fetch = fetch): Promise<number> {
  const r = await f(`${horizon}/accounts/${account}`);
  if (!r.ok) return 0;
  const { balances } = (await r.json()) as {
    balances: { asset_code?: string; asset_issuer?: string; balance: string }[];
  };
  const b = balances.find((x) => x.asset_code === "USDC" && x.asset_issuer === STELLAR.usdcIssuer);
  return b ? Number(b.balance) : 0;
}

/** Most XLM to spend for the USDC, from Horizon's best path plus 2% for price movement. */
export async function quoteXlm(usdc: string, horizon = STELLAR.horizon, f: Fetch = fetch) {
  const u = new URL(`${horizon}/paths/strict-receive`);
  u.searchParams.set("source_assets", "native");
  u.searchParams.set("destination_asset_type", "credit_alphanum4");
  u.searchParams.set("destination_asset_code", "USDC");
  u.searchParams.set("destination_asset_issuer", STELLAR.usdcIssuer);
  u.searchParams.set("destination_amount", usdc);
  const r = await f(u);
  if (!r.ok) throw new Error(`no XLM to USDC path (${r.status})`);
  type Rec = { source_amount: string; path: { asset_type: string; asset_code?: string; asset_issuer?: string }[] };
  const best = ((await r.json()) as { _embedded: { records: Rec[] } })._embedded.records.sort(
    (a, b) => Number(a.source_amount) - Number(b.source_amount),
  )[0];
  if (!best) throw new Error("no XLM to USDC path");
  return {
    maxXlm: (Number(best.source_amount) * SLIPPAGE).toFixed(7),
    path: best.path.map((p) =>
      p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!),
    ),
  };
}

export async function payFromWallet(
  signer: TxSigner,
  p: Payout,
  swap: Awaited<ReturnType<typeof quoteXlm>> | null,
  horizon = STELLAR.horizon,
  f: Fetch = fetch,
): Promise<string> {
  const account = signer.publicKey();
  const a = await f(`${horizon}/accounts/${account}`);
  if (!a.ok) throw new Error("Stellar account not found");
  const { sequence } = (await a.json()) as { sequence: string };
  const op = swap
    ? xlmToUsdcOp({ account, usdcAmount: p.amount, maxXlm: swap.maxXlm, path: swap.path, destination: p.destination })
    : Operation.payment({ destination: p.destination, asset: testnetUsdc(), amount: p.amount });
  const tx = new TransactionBuilder(new Account(account, sequence), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(op)
    .addMemo(memoFor(p))
    .setTimeout(120)
    .build();
  await signer.signTx(tx);
  const r = await f(`${horizon}/transactions`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tx: tx.toXDR() }),
  });
  if (!r.ok) throw new Error(`payment refused (${r.status})`);
  return ((await r.json()) as { hash: string }).hash;
}
