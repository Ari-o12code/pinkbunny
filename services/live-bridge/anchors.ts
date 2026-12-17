// Anchor check: a sponsored 0-XLM account signs in to each test anchor and starts a USDC withdrawal.
// OWN_ANCHOR (host:port, http) is our anchor and must pass. Public anchors are reported only.
import { appendFileSync } from "node:fs";
import { Account, Horizon, Keypair } from "@stellar/stellar-sdk";
import {
  STELLAR,
  buildSponsoredAccountTx,
  readAnchorToml,
  sep10Token,
  sep24Withdraw,
  sep6Withdraw,
  transferInfo,
  type AnchorToml,
} from "@cashout/core";

const PUBLIC_ANCHORS = ["testanchor.stellar.org", "anchor.seevcash.com"];
const OWN = process.env.OWN_ANCHOR;
const log = (s: string) => console.log(`[anchors] ${s}`);
const errText = (e: unknown) => {
  const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : "";
  return ((e instanceof Error ? e.message : String(e)) + cause).replace(/\s+/g, " ").slice(0, 200);
};

// Testnet services drop the odd request, so setup and our own check get three tries.
async function retry<T>(what: string, fn: () => Promise<T>, ok: (v: T) => boolean = () => true): Promise<T> {
  let last: unknown;
  for (let i = 1; i <= 3; i++) {
    try {
      const v = await fn();
      if (ok(v) || i === 3) return v;
      log(`${what}: try ${i} failed, retrying`);
    } catch (e) {
      last = e;
      if (i === 3) break;
      log(`${what}: try ${i} failed (${errText(e)}), retrying`);
    }
    await new Promise((r) => setTimeout(r, 5000 * i));
  }
  throw last;
}

type Withdrawals = Record<string, { enabled?: boolean; types?: Record<string, unknown> }>;

function pickAsset(info: Record<string, unknown> | undefined, toml: AnchorToml): string | undefined {
  const w = (info?.withdraw ?? {}) as Withdrawals;
  const enabled = Object.keys(w).filter((k) => w[k]?.enabled !== false);
  if (enabled.includes("USDC")) return "USDC";
  return enabled[0] ?? (toml.currencies.includes("USDC") ? "USDC" : undefined);
}

// Fills our interactive form and checks the withdrawal waits for the user's USDC.
async function finishOwn(toml: AnchorToml, token: string, url: string, id: string) {
  const form = new URLSearchParams({ amount: "0.1", currency: "NGN", payout_account: "0123456789" });
  const post = await fetch(url, { method: "POST", body: form, redirect: "manual" });
  if (post.status !== 200) throw new Error(`form ${post.status}`);
  const r = await fetch(`${toml.sep24}/transaction?id=${id}`, { headers: { authorization: `Bearer ${token}` } });
  const { transaction: t } = (await r.json()) as { transaction?: Record<string, unknown> };
  if (t?.status !== "pending_user_transfer_start" || !t.withdraw_anchor_account || !t.withdraw_memo)
    throw new Error(`status ${String(t?.status)}`);
  return String(t.status);
}

async function check(domain: string, user: Keypair, own = false) {
  const row: Record<string, string> = { anchor: own ? `${domain} (ours)` : domain };
  try {
    const toml = await readAnchorToml(domain, { allowHttp: own });
    row.seps = [toml.webAuth && "10", toml.sep6 && "6", toml.sep12 && "12", toml.sep24 && "24", toml.sep38 && "38"]
      .filter(Boolean)
      .join(",");
    const info24 = await transferInfo(toml.sep24);
    const info6 = await transferInfo(toml.sep6);
    const useSep24 = Boolean(info24 && pickAsset(info24, toml));
    const info = useSep24 ? info24 : info6;
    const asset = pickAsset(info, toml);
    row.asset = asset ?? "none";

    const token = await sep10Token(domain, toml, user);
    row.sep10 = "ok";
    try {
      await sep10Token(domain, toml, Keypair.random(), user.publicKey());
      row.wrongSig = "ACCEPTED (bad)";
    } catch {
      row.wrongSig = "refused";
    }
    if (!asset) throw new Error("no withdrawable asset");

    const res = useSep24
      ? await sep24Withdraw(toml, token, { asset, account: user.publicKey(), amount: "1" })
      : await sep6Withdraw(toml, token, {
          asset,
          account: user.publicKey(),
          amount: "1",
          type: Object.keys(((info?.withdraw ?? {}) as Withdrawals)[asset]?.types ?? {})[0] ?? "bank_account",
        });
    row.withdraw = `SEP-${useSep24 ? 24 : 6} ${res.status}`;
    // Field names and types only; the interactive URL carries a token.
    row.reply = [
      typeof res.body.type === "string" ? `type=${res.body.type}` : "",
      res.body.id ? "id" : "",
      res.body.url ? "url" : "",
      res.body.how ? "how" : "",
      res.body.account_id ? "account_id" : "",
      typeof res.body.error === "string" ? `error=${res.body.error.slice(0, 80)}` : "",
      Array.isArray(res.body.fields) || res.body.fields ? "fields" : "",
    ]
      .filter(Boolean)
      .join(" ");
    if (own) {
      if (res.status !== 200 || typeof res.body.url !== "string" || typeof res.body.id !== "string")
        throw new Error(`withdraw ${res.status}`);
      row.flow = await finishOwn(toml, token, res.body.url, res.body.id);
    }
  } catch (e) {
    row.error = errText(e);
  }
  return row;
}

async function main() {
  const horizon = new Horizon.Server(STELLAR.horizon);
  const sponsor = Keypair.random();
  const user = Keypair.random();
  await retry("friendbot", async () => {
    const f = await fetch(`https://friendbot.stellar.org/?addr=${sponsor.publicKey()}`);
    // A retry after a funding that did land gets 400, and the account check below settles it.
    if (!f.ok && f.status !== 400) throw new Error(`friendbot ${f.status}`);
  });
  await retry("sponsored account", async () => {
    if (
      await horizon.loadAccount(user.publicKey()).then(
        () => true,
        () => false,
      )
    )
      return;
    const tx = buildSponsoredAccountTx({
      sponsor: new Account(sponsor.publicKey(), (await horizon.loadAccount(sponsor.publicKey())).sequence),
      newAccount: user.publicKey(),
    });
    tx.sign(sponsor, user);
    await horizon.submitTransaction(tx);
  });
  log(`sponsored account ${user.publicKey()} ready with 0 XLM`);

  const rows = [];
  let ownRow: Record<string, string> | undefined;
  if (OWN) {
    ownRow = await retry(
      "our anchor",
      () => check(OWN, user, true),
      (r) => !r.error,
    );
    log(JSON.stringify(ownRow));
    rows.push(ownRow);
  }
  for (const a of PUBLIC_ANCHORS) {
    const r = await check(a, user);
    log(JSON.stringify(r));
    rows.push(r);
  }

  const cols = ["anchor", "seps", "asset", "sep10", "wrongSig", "withdraw", "flow", "reply", "error"];
  const table = [
    `| ${cols.join(" | ")} |`,
    `| ${cols.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${cols.map((c) => r[c as keyof typeof r] ?? "").join(" | ")} |`),
  ].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Anchor check\n${table}\n`);
  // Only our anchor decides the result. A public anchor being down is not our failure.
  if (ownRow && (ownRow.error || ownRow.wrongSig !== "refused" || !ownRow.flow)) process.exitCode = 1;
}

main().catch((e) => {
  log(`failed: ${errText(e)}`);
  process.exit(1);
});
