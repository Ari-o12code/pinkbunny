// Serverless entry: Postgres for state, and a payment catch-up on each status read instead of a stream.
import { Keypair, rpc } from "@stellar/stellar-sdk";
import type { Sql } from "postgres";
import { STELLAR } from "@cashout/core/src/constants";
import { deadline, withDeadlines } from "@cashout/core/src/deadline";
import type { LimiterFactory } from "@cashout/core/src/rateLimit";
import { horizonAccounts } from "./accounts.js";
import { horizonServer } from "./horizon.js";
import { createApp } from "./app.js";
import { rpcEscrow } from "./escrowChain.js";
import { PgStore } from "./pgStore.js";
import { railFromEnv } from "./rails.js";
import { horizonPayer, recover } from "./recover.js";
import { horizonPages, syncPayments, throttled } from "./sync.js";

type Env = Record<string, string | undefined>;
const need = (env: Env, k: string) => {
  const v = env[k];
  if (!v) throw new Error(`missing ${k}`);
  return v;
};

/** onStall runs when a database call times out, so the caller can drop a stuck connection. */
export function hostedAnchor(sql: Sql, env: Env = process.env, onStall?: () => void, limiters?: LimiterFactory) {
  const horizon = horizonServer();
  const store = withDeadlines(new PgStore(sql), 15_000, "db", {}, onStall);
  const accounts = horizonAccounts(horizon);
  const loadAccount = (id: string) => deadline(accounts(id), 15_000, "horizon.loadAccount");
  const distribution = need(env, "ANCHOR_DISTRIBUTION_ACCOUNT");
  const rail = railFromEnv(env);
  // The distribution account is the P2P liquidity provider on testnet.
  const key = env.ANCHOR_DISTRIBUTION_SECRET ? Keypair.fromSecret(env.ANCHOR_DISTRIBUTION_SECRET) : undefined;
  const p2p =
    env.ESCROW_CONTRACT && key
      ? rpcEscrow(new rpc.Server(STELLAR.rpc), env.ESCROW_CONTRACT, key, STELLAR.passphrase)
      : undefined;
  const send = key ? horizonPayer(horizon, key) : undefined;
  const sync = throttled(
    () => syncPayments(horizonPages(horizon, distribution), store, distribution, rail, send),
    3000,
  );
  const recovery = throttled(() => recover({ store, rail, send, chain: p2p }), 60_000);
  return createApp(
    {
      homeDomain: need(env, "ANCHOR_HOME_DOMAIN"),
      baseUrl: need(env, "ANCHOR_BASE_URL"),
      signingKey: Keypair.fromSecret(need(env, "ANCHOR_SIGNING_SECRET")),
      jwtSecret: need(env, "ANCHOR_JWT_SECRET"),
      distributionAccount: distribution,
      escrowAdmin: env.ESCROW_ADMIN,
    },
    { store, loadAccount, sync, recover: recovery, rail, p2p, limiters },
  );
}
