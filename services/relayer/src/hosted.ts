// Serverless entry. The platform sets x-real-ip to the caller's address.
import type { Sql } from "postgres";
import { withDeadlines, type LimiterFactory } from "@cashout/core";
import { createApp } from "./app.js";
import { networkDeps } from "./deps.js";
import { pgMeter, pgPending, pgReplay } from "./pg.js";

export function hostedRelayer(
  sql: Sql,
  env: Record<string, string | undefined> = process.env,
  onStall?: () => void,
  extra: { limiters?: LimiterFactory; background?: (work: Promise<unknown>) => void } = {},
) {
  // Submits wait for a ledger, so they get longer than reads; all stay inside the function's limit.
  const deps = withDeadlines(
    networkDeps(env, (c) => c.req.header("x-real-ip") ?? "unknown"),
    15_000,
    "network",
    {
      submitClassic: 40_000,
      sendInvoke: 45_000,
    },
  );
  return createApp({
    ...deps,
    meter: withDeadlines(pgMeter(sql), 15_000, "db", {}, onStall),
    replay: withDeadlines(pgReplay(sql), 15_000, "db", {}, onStall),
    pending: withDeadlines(pgPending(sql), 15_000, "db", {}, onStall),
    ...extra,
  });
}
