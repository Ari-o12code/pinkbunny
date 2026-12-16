// Anchor check: a sponsored 0-XLM account signs in to each test anchor and starts a USDC withdrawal.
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

const ANCHORS = ["testanchor.stellar.org", "anchor.seevcash.com", "tr-mock-anchor.fly.dev"];
const log = (s: string) => console.log(`[anchors] ${s}`);
const errText = (e: unknown) => {
  const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : "";
  return ((e instanceof Error ? e.message : String(e)) + cause).replace(/\s+/g, " ").slice(0, 200);
};

type Withdrawals = Record<string, { enabled?: boolean; types?: Record<string, unknown> }>;

function pickAsset(info: Record<string, unknown> | undefined, toml: AnchorToml): string | undefined {
  const w = (info?.withdraw ?? {}) as Withdrawals;
  const enabled = Object.keys(w).filter((k) => w[k]?.enabled !== false);
  if (enabled.includes("USDC")) return "USDC";
  return enabled[0] ?? (toml.currencies.includes("USDC") ? "USDC" : undefined);
}

async function check(domain: string, user: Keypair) {
  const row: Record<string, string> = { anchor: domain };
  try {
    const toml = await readAnchorToml(domain);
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
  } catch (e) {
    row.error = errText(e);
  }
  return row;
}

async function main() {
  const horizon = new Horizon.Server(STELLAR.horizon);
  const sponsor = Keypair.random();
  const user = Keypair.random();
  const f = await fetch(`https://friendbot.stellar.org/?addr=${sponsor.publicKey()}`);
  if (!f.ok) throw new Error(`friendbot ${f.status}`);
  const tx = buildSponsoredAccountTx({
    sponsor: new Account(sponsor.publicKey(), (await horizon.loadAccount(sponsor.publicKey())).sequence),
    newAccount: user.publicKey(),
  });
  tx.sign(sponsor, user);
  await horizon.submitTransaction(tx);
  log(`sponsored account ${user.publicKey()} ready with 0 XLM`);

  const rows = [];
  for (const a of ANCHORS) {
    const r = await check(a, user);
    log(JSON.stringify(r));
    rows.push(r);
  }

  const cols = ["anchor", "seps", "asset", "sep10", "wrongSig", "withdraw", "reply", "error"];
  const table = [
    `| ${cols.join(" | ")} |`,
    `| ${cols.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${cols.map((c) => r[c as keyof typeof r] ?? "").join(" | ")} |`),
  ].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Anchor check\n${table}\n`);
  if (rows.some((r) => r.error || r.wrongSig !== "refused")) process.exitCode = 1;
}

main().catch((e) => {
  log(`failed: ${errText(e)}`);
  process.exit(1);
});
