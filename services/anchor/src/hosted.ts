// Serverless entry: Postgres for state, and a payment catch-up on each status read instead of a stream.
import { Horizon, Keypair } from "@stellar/stellar-sdk";
import type { Sql } from "postgres";
import { STELLAR } from "@cashout/core/src/constants";
import { horizonAccounts } from "./accounts.js";
import { createApp } from "./app.js";
import { PgStore } from "./pgStore.js";
import { railFromEnv } from "./rails.js";
import { horizonPages, syncPayments, throttled } from "./sync.js";

type Env = Record<string, string | undefined>;
const need = (env: Env, k: string) => {
  const v = env[k];
  if (!v) throw new Error(`missing ${k}`);
  return v;
};

export function hostedAnchor(sql: Sql, env: Env = process.env) {
  const horizon = new Horizon.Server(STELLAR.horizon);
  const store = new PgStore(sql);
  const distribution = need(env, "ANCHOR_DISTRIBUTION_ACCOUNT");
  const rail = railFromEnv(env);
  const sync = throttled(() => syncPayments(horizonPages(horizon, distribution), store, distribution, rail), 3000);
  return createApp(
    {
      homeDomain: need(env, "ANCHOR_HOME_DOMAIN"),
      baseUrl: need(env, "ANCHOR_BASE_URL"),
      signingKey: Keypair.fromSecret(need(env, "ANCHOR_SIGNING_SECRET")),
      jwtSecret: need(env, "ANCHOR_JWT_SECRET"),
      distributionAccount: distribution,
    },
    { store, loadAccount: horizonAccounts(horizon), sync, rail },
  );
}
