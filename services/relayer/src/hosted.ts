// Serverless entry. The platform sets x-real-ip to the caller's address.
import type { Sql } from "postgres";
import { createApp } from "./app.js";
import { networkDeps } from "./deps.js";
import { pgMeter, pgPending, pgReplay } from "./pg.js";

export function hostedRelayer(sql: Sql, env: Record<string, string | undefined> = process.env) {
  const deps = networkDeps(env, (c) => c.req.header("x-real-ip") ?? "unknown");
  return createApp({ ...deps, meter: pgMeter(sql), replay: pgReplay(sql), pending: pgPending(sql) });
}
