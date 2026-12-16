// Local entry. Keys come from the environment, never from the repo.
import { serve } from "@hono/node-server";
import { Horizon, Keypair } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";
import { horizonAccounts } from "./accounts.js";
import { createApp } from "./app.js";
import { railFromEnv } from "./rails.js";
import { MemoryStore } from "./store.js";
import { watchPayments } from "./watch.js";

const need = (k: string) => process.env[k] ?? (console.error(`missing ${k}`), process.exit(1));
const horizon = new Horizon.Server(STELLAR.horizon);
const port = Number(process.env.PORT ?? 8787);
const store = new MemoryStore();
const distribution = need("ANCHOR_DISTRIBUTION_ACCOUNT");
const rail = railFromEnv(process.env);

const app = createApp(
  {
    homeDomain: need("ANCHOR_HOME_DOMAIN"),
    baseUrl: need("ANCHOR_BASE_URL"),
    signingKey: Keypair.fromSecret(need("ANCHOR_SIGNING_SECRET")),
    jwtSecret: need("ANCHOR_JWT_SECRET"),
    distributionAccount: distribution,
  },
  { store, loadAccount: horizonAccounts(horizon), rail },
);

serve({ fetch: app.fetch, port }, () => console.log(`anchor on :${port}`));
watchPayments(horizon, store, distribution, rail);
