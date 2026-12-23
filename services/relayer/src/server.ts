// Local entry.
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { EnvKeyError, publicKeys, secretKey } from "@cashout/core";
import { createApp } from "./app.js";
import { networkDeps } from "./deps.js";

const file = "services/relayer/.env";
try {
  secretKey(process.env, "RELAYER_SPONSOR_SECRET", file);
  publicKeys(process.env, "RELAYER_PAYEES", file);
} catch (e) {
  if (!(e instanceof EnvKeyError)) throw e;
  console.error(e.message);
  process.exit(1);
}

const port = Number(process.env.PORT ?? 8788);
const app = createApp(networkDeps(process.env, (c) => getConnInfo(c).remote.address ?? "unknown"));

serve({ fetch: app.fetch, port }, () => console.log(`relayer on :${port}`));
