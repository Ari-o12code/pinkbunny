// Vercel function entry. Environment variables hold every secret.
import { getRequestListener } from "@hono/node-server";
import { Keypair } from "@stellar/stellar-sdk";
import postgres from "postgres";
import { horizonServer } from "@cashout/anchor/src/horizon";
import { deadline } from "@cashout/core/src/deadline";
import { hostedAnchor } from "@cashout/anchor/src/hosted";
import { hostedRelayer } from "@cashout/relayer/src/hosted";
import { combine, once } from "./app.js";
import { bootstrapTestnet } from "./bootstrap.js";
import { resettable } from "./db.js";
import { hostedEnv } from "./config.js";

const env = hostedEnv(process.env);
if (!env.DATABASE_URL) throw new Error("missing DATABASE_URL");
// Transaction pooler: no prepared statements, one connection per instance, replaced if a query hangs.
const url = env.DATABASE_URL;
const { sql, reset } = resettable(() =>
  postgres(url, { prepare: false, max: 1, idle_timeout: 20, connect_timeout: 10, ssl: "require" }),
);

const accounts = once(async () => {
  if (!env.ANCHOR_DISTRIBUTION_SECRET || !env.RELAYER_SPONSOR_SECRET) throw new Error("keys not configured");
  const distribution = Keypair.fromSecret(env.ANCHOR_DISTRIBUTION_SECRET);
  if (distribution.publicKey() !== env.ANCHOR_DISTRIBUTION_ACCOUNT) throw new Error("distribution key mismatch");
  const sponsor = Keypair.fromSecret(env.RELAYER_SPONSOR_SECRET).publicKey();
  await deadline(bootstrapTestnet(horizonServer(), sponsor, distribution), 30_000, "bootstrap").catch((e: Error) => {
    console.error(`bootstrap failed: ${e.message}`);
    throw e;
  });
});

const app = combine(hostedAnchor(sql, env, reset), hostedRelayer(sql, env, reset), {
  db: () => sql`select 1`,
  accounts,
});

export default getRequestListener(app.fetch);
