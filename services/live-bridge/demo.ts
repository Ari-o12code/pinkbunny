// One command for a local PinkBunny on Stellar testnet: writes throwaway keys to git-ignored .env files,
// funds them from friendbot, then starts the anchor, the relayer and the site. Prints public keys only.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  NotFoundError,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core";

const FRIENDBOT = "https://friendbot.stellar.org";
const root = new URL("../../", import.meta.url);
const anchorEnv = new URL("services/anchor/.env", root);
const relayerEnv = new URL("services/relayer/.env", root);
const start = !process.argv.includes("--no-start");

if (STELLAR.passphrase !== Networks.TESTNET || new URL(STELLAR.horizon).host !== "horizon-testnet.stellar.org") {
  console.error("The demo runs on Stellar testnet only.");
  process.exit(1);
}

const parse = (file: URL): Record<string, string> =>
  existsSync(file)
    ? Object.fromEntries(
        readFileSync(file, "utf8")
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("#") && l.includes("="))
          .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
      )
    : {};
const write = (file: URL, vars: Record<string, string>) =>
  writeFileSync(
    file,
    Object.entries(vars)
      .map(([k, v]) => `${k}=${v}\n`)
      .join(""),
    { mode: 0o600 },
  );
const payees = (v: string | undefined) => {
  const list = (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length && list.every((p) => StrKey.isValidEd25519PublicKey(p)) ? list.join(",") : null;
};
const seed = (v: string | undefined) => (v && StrKey.isValidEd25519SecretSeed(v) ? Keypair.fromSecret(v) : null);

const horizon = new Horizon.Server(STELLAR.horizon);
const offline = (e: unknown) =>
  /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT/.test(
    `${(e as Error)?.message} ${((e as { cause?: Error })?.cause as { code?: string })?.code ?? ""}`,
  );
/** Runs a network call and names the host when it can't be reached. */
async function reach<T>(url: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (offline(e))
      throw new Error(`Can't reach ${new URL(url).host}. The demo needs network access to Stellar testnet.`);
    throw e;
  }
}
const usdc = new Asset("USDC", STELLAR.usdcIssuer);

async function funded(kp: Keypair) {
  try {
    return await reach(STELLAR.horizon, () => horizon.loadAccount(kp.publicKey()));
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e;
  }
  const r = await reach(FRIENDBOT, () => fetch(`${FRIENDBOT}/?addr=${kp.publicKey()}`));
  if (!r.ok) throw new Error(`friendbot could not fund ${kp.publicKey()} (${r.status}); try again in a minute`);
  return reach(STELLAR.horizon, () => horizon.loadAccount(kp.publicKey()));
}

async function trustUsdc(kp: Keypair) {
  const account = await funded(kp);
  if (
    account.balances.some((b) => "asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === STELLAR.usdcIssuer)
  )
    return;
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  await reach(STELLAR.horizon, () => horizon.submitTransaction(tx));
}

const a = parse(anchorEnv);
const signing = seed(a.ANCHOR_SIGNING_SECRET) ?? Keypair.random();
const distribution = seed(a.ANCHOR_DISTRIBUTION_SECRET) ?? Keypair.random();
write(anchorEnv, {
  ...a,
  ANCHOR_HOME_DOMAIN: a.ANCHOR_HOME_DOMAIN || "localhost:8787",
  ANCHOR_BASE_URL: a.ANCHOR_BASE_URL || "http://localhost:8787",
  ANCHOR_SIGNING_SECRET: signing.secret(),
  ANCHOR_JWT_SECRET:
    a.ANCHOR_JWT_SECRET && a.ANCHOR_JWT_SECRET.length >= 32 ? a.ANCHOR_JWT_SECRET : randomBytes(32).toString("hex"),
  ANCHOR_DISTRIBUTION_SECRET: distribution.secret(),
  ANCHOR_DISTRIBUTION_ACCOUNT: distribution.publicKey(),
});

const r = parse(relayerEnv);
const sponsor = seed(r.RELAYER_SPONSOR_SECRET) ?? Keypair.random();
write(relayerEnv, {
  ...r,
  PORT: r.PORT || "8788",
  RELAYER_ALLOWED_ORIGINS: r.RELAYER_ALLOWED_ORIGINS || "http://localhost:5173",
  RELAYER_SPONSOR_SECRET: sponsor.secret(),
  RELAYER_PAYEES: payees(r.RELAYER_PAYEES) ?? distribution.publicKey(),
});

console.log("Keys are in services/anchor/.env and services/relayer/.env (git-ignored).");
console.log(`anchor signing key   ${signing.publicKey()}`);
console.log(`anchor distribution  ${distribution.publicKey()}`);
console.log(`relayer fee sponsor  ${sponsor.publicKey()}`);
console.log("Funding on Stellar testnet...");
try {
  await funded(sponsor);
  await trustUsdc(distribution);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
console.log("Funded. The distribution account trusts testnet USDC.");
if (!start) process.exit(0);

const pnpm = process.env.npm_execpath;
const run = (name: string, filter: string, script: string): ChildProcess => {
  const args = ["--filter", filter, script];
  // pnpm may run as a JavaScript file or as a native binary.
  const [cmd, cmdArgs] = !pnpm
    ? ["pnpm", args]
    : /\.[cm]?js$/.test(pnpm)
      ? [process.execPath, [pnpm, ...args]]
      : [pnpm, args];
  const child = spawn(cmd, cmdArgs, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  const tag = (chunk: Buffer) =>
    chunk
      .toString()
      .split("\n")
      .filter(Boolean)
      .forEach((l) => console.log(`[${name}] ${l}`));
  child.stdout?.on("data", tag);
  child.stderr?.on("data", tag);
  return child;
};
const children = [
  run("anchor", "@cashout/anchor", "start"),
  run("relayer", "@cashout/relayer", "start"),
  run("site", "@cashout/web", "dev"),
];
console.log("Starting. Open http://localhost:5173 when the site is ready. Press Ctrl+C to stop.");
const stop = () => {
  for (const c of children) c.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const c of children) c.on("exit", (code) => code && stop());
