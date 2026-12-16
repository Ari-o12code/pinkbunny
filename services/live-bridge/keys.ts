// Writes throwaway testnet keys to a git-ignored .env.
import { existsSync, writeFileSync } from "node:fs";
import { Keypair as SolKeypair } from "@solana/web3.js";
import { Keypair } from "@stellar/stellar-sdk";

const file = new URL("./.env", import.meta.url);
if (existsSync(file)) {
  console.error(".env already exists; delete it first if you want new keys.");
  process.exit(1);
}
const sponsor = Keypair.random();
const user = Keypair.random();
const sol = await SolKeypair.generate();
writeFileSync(
  file,
  [
    `STELLAR_SPONSOR_SECRET=${sponsor.secret()}`,
    `STELLAR_USER_SECRET=${user.secret()}`,
    `SOLANA_OWNER_SECRET=${JSON.stringify([...sol.secretKey])}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);
console.log(`stellar sponsor ${sponsor.publicKey()}`);
console.log(`stellar user    ${user.publicKey()}`);
console.log(`solana owner    ${sol.publicKey.toBase58()}`);
