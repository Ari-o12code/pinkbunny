// Vercel function entry. Environment variables hold every secret.
import { getRequestListener } from "@hono/node-server";
import { Horizon, Keypair } from "@stellar/stellar-sdk";
import postgres from "postgres";
import { STELLAR } from "@cashout/core/src/constants";
import { hostedAnchor } from "@cashout/anchor/src/hosted";
import { hostedRelayer } from "@cashout/relayer/src/hosted";
import { combine } from "./app.js";
import { bootstrapTestnet } from "./bootstrap.js";
import { hostedEnv } from "./config.js";

const env = hostedEnv(process.env);
if (!env.DATABASE_URL) throw new Error("missing DATABASE_URL");
// Transaction pooler: no prepared statements, one connection per instance.
const sql = postgres(env.DATABASE_URL, {
  prepare: false,
  max: 1,
  idle_timeout: 20,
  connect_timeout: 10,
  ssl: "require",
});

const app = combine(hostedAnchor(sql, env), hostedRelayer(sql, env), () => sql`select 1`);

if (env.ANCHOR_DISTRIBUTION_SECRET && env.RELAYER_SPONSOR_SECRET) {
  const distribution = Keypair.fromSecret(env.ANCHOR_DISTRIBUTION_SECRET);
  if (distribution.publicKey() !== env.ANCHOR_DISTRIBUTION_ACCOUNT) throw new Error("distribution key mismatch");
  const sponsor = Keypair.fromSecret(env.RELAYER_SPONSOR_SECRET).publicKey();
  bootstrapTestnet(new Horizon.Server(STELLAR.horizon), sponsor, distribution).catch((e: Error) =>
    console.error(`bootstrap failed: ${e.message}`),
  );
}

export default getRequestListener(app.fetch);
