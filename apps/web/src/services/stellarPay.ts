// Pays the payout partner straight from the user's own Stellar wallet, swapping XLM if they hold no USDC.
import { UserError } from "../userError";
import { Account, Asset, BASE_FEE, Operation, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import type { TxSigner } from "@cashout/core/src/anchor";
import { STELLAR } from "@cashout/core/src/constants";
import { testnetUsdc } from "@cashout/core/src/sponsor";
import { xlmToUsdcOp } from "@cashout/core/src/stellarSource";
import { memoFor, type Payout } from "./memo";

type Fetch = typeof fetch;

const SLIPPAGE = 1.02;

export async function usdcBalance(account: string, horizon = STELLAR.horizon, f: Fetch = fetch): Promise<number> {
  return (await usdcLine(account, horizon, f).catch(() => null)) ?? 0;
}

/** The account's USDC balance, or null when it has no USDC trustline. */
async function usdcLine(account: string, horizon: string, f: Fetch): Promise<number | null> {
  const r = await f(`${horizon}/accounts/${account}`);
  if (!r.ok) throw new UserError("Stellar account not found");
  const { balances } = (await r.json()) as {
    balances: { asset_code?: string; asset_issuer?: string; balance: string }[];
  };
  const b = balances.find((x) => x.asset_code === "USDC" && x.asset_issuer === STELLAR.usdcIssuer);
  return b ? Number(b.balance) : null;
}

// Base reserve per ledger entry, plus a little XLM kept back for fees.
const RESERVE_XLM = 0.5;
const FEE_BUFFER_XLM = 1;

/** Why the wallet cannot cover `usdc`, counting XLM it could swap, or null when it can or the network cannot tell. */
export async function stellarShortfall(account: string, usdc: string, horizon = STELLAR.horizon, f: Fetch = fetch) {
  const r = await f(`${horizon}/accounts/${account}`);
  if (r.status === 404) return "This Stellar wallet is not funded on testnet yet. Add XLM or USDC, then try again";
  if (!r.ok) return null;
  const a = (await r.json()) as {
    subentry_count: number;
    balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }[];
  };
  const line = a.balances.find((x) => x.asset_code === "USDC" && x.asset_issuer === STELLAR.usdcIssuer);
  const held = Number(line?.balance ?? 0);
  if (held >= Number(usdc)) return null;
  const xlm = Number(a.balances.find((x) => x.asset_type === "native")?.balance ?? 0);
  const entries = 2 + a.subentry_count + (line ? 0 : 1);
  const spendable = xlm - entries * RESERVE_XLM - FEE_BUFFER_XLM;
  const quote = await quoteXlm(usdc, horizon, f).catch(() => null);
  if (!quote || spendable >= Number(quote.maxXlm)) return null;
  return `This wallet holds ${held} USDC and not enough XLM to swap for the ${usdc} USDC you chose. Add funds or lower the amount`;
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
  if (!best) throw new UserError("XLM can't be swapped to USDC right now. Try again soon or send USDC.");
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
  const op = swap
    ? xlmToUsdcOp({ account, usdcAmount: p.amount, maxXlm: swap.maxXlm, path: swap.path, destination: p.destination })
    : Operation.payment({ destination: p.destination, asset: testnetUsdc(), amount: p.amount });
  return submitOwn(signer, [op], memoFor(p), horizon, f);
}

/** Puts enough USDC in the wallet for an escrow lock, adding the trustline and swapping XLM as needed. */
export async function holdUsdc(signer: TxSigner, usdc: string, horizon = STELLAR.horizon, f: Fetch = fetch) {
  const account = signer.publicKey();
  const have = await usdcLine(account, horizon, f);
  if (have !== null && have >= Number(usdc)) return;
  const short = (Number(usdc) - (have ?? 0)).toFixed(7);
  const swap = await quoteXlm(short, horizon, f);
  const ops = [
    ...(have === null ? [Operation.changeTrust({ asset: testnetUsdc() })] : []),
    xlmToUsdcOp({ account, usdcAmount: short, maxXlm: swap.maxXlm, path: swap.path, destination: account }),
  ];
  await submitOwn(signer, ops, undefined, horizon, f);
}

async function submitOwn(
  signer: TxSigner,
  ops: xdr.Operation[],
  memo: ReturnType<typeof memoFor> | undefined,
  horizon: string,
  f: Fetch,
): Promise<string> {
  const account = signer.publicKey();
  const a = await f(`${horizon}/accounts/${account}`);
  if (!a.ok) throw new UserError("Stellar account not found");
  const { sequence } = (await a.json()) as { sequence: string };
  const b = new TransactionBuilder(new Account(account, sequence), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  });
  for (const op of ops) b.addOperation(op);
  if (memo) b.addMemo(memo);
  const tx = b.setTimeout(120).build();
  await signer.signTx(tx);
  const r = await f(`${horizon}/transactions`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tx: tx.toXDR() }),
  });
  if (!r.ok) throw new Error(`payment refused (${r.status})`);
  return ((await r.json()) as { hash: string }).hash;
}

/** Whether the account exists and can hold testnet USDC. */
export async function acceptsUsdc(account: string, horizon = STELLAR.horizon, f: Fetch = fetch): Promise<boolean> {
  return (await usdcLine(account, horizon, f).catch(() => null)) !== null;
}
