// Local entry. Keys come from the environment, never from the repo.
import { serve } from "@hono/node-server";
import { Horizon, Keypair, NotFoundError } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";
import { createApp } from "./app.js";
import { MemoryStore } from "./store.js";
import { watchPayments } from "./watch.js";

const need = (k: string) => process.env[k] ?? (console.error(`missing ${k}`), process.exit(1));
const horizon = new Horizon.Server(STELLAR.horizon);
const port = Number(process.env.PORT ?? 8787);
const store = new MemoryStore();
const distribution = need("ANCHOR_DISTRIBUTION_ACCOUNT");

const app = createApp(
  {
    homeDomain: need("ANCHOR_HOME_DOMAIN"),
    baseUrl: need("ANCHOR_BASE_URL"),
    signingKey: Keypair.fromSecret(need("ANCHOR_SIGNING_SECRET")),
    jwtSecret: need("ANCHOR_JWT_SECRET"),
    distributionAccount: distribution,
  },
  {
    store,
    loadAccount: async (id) => {
      try {
        const a = await horizon.loadAccount(id);
        return {
          signers: a.signers.map((s) => ({ key: s.key, weight: s.weight })),
          medThreshold: a.thresholds.med_threshold,
        };
      } catch (e) {
        // Only a missing account falls back to its own key. Any other error fails the sign-in.
        if (e instanceof NotFoundError) return null;
        throw e;
      }
    },
  },
);

serve({ fetch: app.fetch, port }, () => console.log(`anchor on :${port}`));
watchPayments(horizon, store, distribution);
