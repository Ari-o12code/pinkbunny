// Vercel function entry. Environment variables hold every secret.
import { getRequestListener } from "@hono/node-server";
import { Keypair } from "@stellar/stellar-sdk";
import postgres from "postgres";
import { waitUntil } from "@vercel/functions";
import { horizonServer } from "@cashout/anchor/src/horizon";
import { deadline } from "@cashout/core/src/deadline";
import { hostedAnchor } from "@cashout/anchor/src/hosted";
import { hostedRelayer } from "@cashout/relayer/src/hosted";
import { combine, once } from "./app.js";
import { bootstrapTestnet } from "./bootstrap.js";
import { POOLER_OPTIONS, pgLimiters, resettable } from "./db.js";
import { hostedEnv } from "./config.js";

const env = hostedEnv(process.env);
if (!env.DATABASE_URL) throw new Error("missing DATABASE_URL");
// One connection per instance, replaced if a query still hangs.
const url = env.DATABASE_URL;
const { sql, reset } = resettable(() => postgres(url, POOLER_OPTIONS));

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

const limiters = pgLimiters(sql);
const app = combine(
  hostedAnchor(sql, env, reset, limiters),
  hostedRelayer(sql, env, reset, { limiters, background: waitUntil }),
  {
    db: () => sql`select 1`,
    accounts,
  },
);

export default getRequestListener(app.fetch);
