// Minimal anchor client: stellar.toml, SEP-10 sign-in, SEP-6 and SEP-24 info and withdrawal start.
import { Keypair, StellarToml, TransactionBuilder, WebAuth, type Transaction } from "@stellar/stellar-sdk";
import { STELLAR } from "./constants.js";

export interface AnchorToml {
  webAuth?: string;
  signingKey?: string;
  sep6?: string;
  sep24?: string;
  sep12?: string;
  sep38?: string;
  currencies: string[];
}

// allowHttp is for a local anchor in tests only.
export async function readAnchorToml(domain: string, opts: { allowHttp?: boolean } = {}): Promise<AnchorToml> {
  const t = await StellarToml.Resolver.resolve(domain, { allowHttp: opts.allowHttp });
  return {
    webAuth: t.WEB_AUTH_ENDPOINT,
    signingKey: t.SIGNING_KEY,
    sep6: t.TRANSFER_SERVER,
    sep24: t.TRANSFER_SERVER_SEP0024,
    sep12: t.KYC_SERVER,
    sep38: t.ANCHOR_QUOTE_SERVER,
    currencies: (t.CURRENCIES ?? []).map((c) => c.code ?? "?"),
  };
}

export class AnchorError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/** A key that signs on the user's device without exposing its secret. */
export interface TxSigner {
  publicKey(): string;
  signTx(tx: Transaction): Promise<void>;
}

// Returns a SEP-10 JWT. Checks the challenge before signing it.
export async function sep10Token(
  domain: string,
  toml: AnchorToml,
  signer: Keypair | TxSigner,
  account = signer.publicKey(),
) {
  try {
    return await sep10Once(domain, toml, signer, account);
  } catch (e) {
    // A local key can sign a fresh challenge without asking anyone, so one server hiccup gets a second try.
    const status = e instanceof AnchorError ? e.status : undefined;
    if (!(signer instanceof Keypair) || !status || status < 500) throw e;
    return sep10Once(domain, toml, signer, account);
  }
}

async function sep10Once(domain: string, toml: AnchorToml, signer: Keypair | TxSigner, account: string) {
  if (!toml.webAuth || !toml.signingKey) throw new AnchorError("no SEP-10 in stellar.toml");
  const c = await fetch(`${toml.webAuth}?account=${account}&home_domain=${domain}`);
  if (!c.ok) throw new AnchorError(`challenge ${c.status}: ${(await c.text()).slice(0, 120)}`, c.status);
  const { transaction, network_passphrase } = (await c.json()) as { transaction: string; network_passphrase?: string };
  const passphrase = network_passphrase ?? STELLAR.passphrase;
  const { tx } = WebAuth.readChallengeTx(transaction, toml.signingKey, passphrase, domain, new URL(toml.webAuth).host);
  if (signer instanceof Keypair) tx.sign(signer);
  else await signer.signTx(tx);
  const r = await fetch(toml.webAuth, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ transaction: TransactionBuilder.fromXDR(tx.toXDR(), passphrase).toXDR() }),
  });
  if (!r.ok) throw new AnchorError(`token ${r.status}`, r.status);
  const { token } = (await r.json()) as { token?: string };
  if (!token) throw new AnchorError("no token in SEP-10 response");
  return token;
}

export interface WithdrawStart {
  status: number;
  body: Record<string, unknown>;
}

const json = async (r: Response) => ((await r.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;

export async function sep6Withdraw(
  toml: AnchorToml,
  token: string,
  q: { asset: string; type: string; account: string; amount?: string },
): Promise<WithdrawStart> {
  if (!toml.sep6) throw new AnchorError("no SEP-6 server");
  const u = new URL(`${toml.sep6.replace(/\/$/, "")}/withdraw`);
  u.searchParams.set("asset_code", q.asset);
  u.searchParams.set("type", q.type);
  u.searchParams.set("account", q.account);
  if (q.amount) u.searchParams.set("amount", q.amount);
  const r = await fetch(u, { headers: { authorization: `Bearer ${token}` } });
  return { status: r.status, body: await json(r) };
}

export async function sep24Withdraw(
  toml: AnchorToml,
  token: string,
  q: { asset: string; account: string; amount?: string; extra?: Record<string, string> },
): Promise<WithdrawStart> {
  if (!toml.sep24) throw new AnchorError("no SEP-24 server");
  const r = await fetch(`${toml.sep24.replace(/\/$/, "")}/transactions/withdraw/interactive`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      ...q.extra,
      asset_code: q.asset,
      account: q.account,
      ...(q.amount ? { amount: q.amount } : {}),
    }),
  });
  return { status: r.status, body: await json(r) };
}

export async function sep24Transaction(toml: AnchorToml, token: string, id: string) {
  if (!toml.sep24) throw new AnchorError("no SEP-24 server");
  const r = await fetch(`${toml.sep24.replace(/\/$/, "")}/transaction?id=${encodeURIComponent(id)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new AnchorError(`transaction ${r.status}`, r.status);
  return ((await json(r)).transaction ?? {}) as Record<string, string | undefined>;
}

export async function transferInfo(server: string | undefined): Promise<Record<string, unknown> | undefined> {
  if (!server) return undefined;
  const r = await fetch(`${server.replace(/\/$/, "")}/info`);
  return r.ok ? json(r) : undefined;
}
