// One Postgres client per instance that can be swapped out when a query hangs.
import type { Options, Sql } from "postgres";

// Supabase's transaction pooler hangs on pipelined queries, so send one at a time and time each out.
export const POOLER_OPTIONS = {
  prepare: false,
  max: 1,
  max_pipeline: 1,
  query_timeout: 10,
  idle_timeout: 20,
  connect_timeout: 10,
  ssl: "require",
} satisfies Options<Record<string, never>>;

export function resettable(make: () => Sql) {
  let current = make();
  const sql = new Proxy(function () {} as unknown as Sql, {
    apply: (_, __, args) => Reflect.apply(current as unknown as (...a: unknown[]) => unknown, current, args),
    get: (_, key) => {
      const v: unknown = Reflect.get(current, key);
      return typeof v === "function" ? v.bind(current) : v;
    },
  });
  /** Drops the stuck client without waiting for it; later queries use a fresh one. */
  const reset = () => {
    const old = current;
    current = make();
    old.end({ timeout: 0 }).catch(() => undefined);
    console.error("db client reset after a stalled query");
  };
  return { sql, reset };
}
