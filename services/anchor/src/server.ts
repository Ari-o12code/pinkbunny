// Local entry. Keys come from the environment, never from the repo.
import { serve } from "@hono/node-server";
import { Horizon, Keypair } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";
import { EnvKeyError, publicKey, secretKey, text } from "@cashout/core/src/envKeys";
import { horizonAccounts } from "./accounts.js";
import { createApp } from "./app.js";
import { railFromEnv } from "./rails.js";
import { MemoryStore } from "./store.js";
import { watchPayments } from "./watch.js";

const file = "services/anchor/.env";
const read = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (!(e instanceof EnvKeyError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
};
const env = process.env;
const horizon = new Horizon.Server(STELLAR.horizon);
const port = Number(process.env.PORT ?? 8787);
const store = new MemoryStore();
const distribution = read(() => publicKey(env, "ANCHOR_DISTRIBUTION_ACCOUNT", file));
const rail = railFromEnv(process.env);

const app = createApp(
  {
    homeDomain: read(() => text(env, "ANCHOR_HOME_DOMAIN", file)),
    baseUrl: read(() => text(env, "ANCHOR_BASE_URL", file)),
    signingKey: Keypair.fromSecret(read(() => secretKey(env, "ANCHOR_SIGNING_SECRET", file))),
    jwtSecret: read(() => text(env, "ANCHOR_JWT_SECRET", file)),
    distributionAccount: distribution,
  },
  { store, loadAccount: horizonAccounts(horizon), rail },
);

serve({ fetch: app.fetch, port }, () => console.log(`anchor on :${port}`));
watchPayments(horizon, store, distribution, rail);
