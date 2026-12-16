// Local entry.
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createApp } from "./app.js";
import { networkDeps } from "./deps.js";

const port = Number(process.env.PORT ?? 8788);
const app = createApp(networkDeps(process.env, (c) => getConnInfo(c).remote.address ?? "unknown"));

serve({ fetch: app.fetch, port }, () => console.log(`relayer on :${port}`));
