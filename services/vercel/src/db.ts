// One Postgres client per instance that can be swapped out when a query hangs.
import type { Options, Sql } from "postgres";
import type { LimiterFactory } from "@cashout/core/src/rateLimit";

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

// Per-minute counts in the database, so every instance sees the same total.
// A slow or failed count lets the request through: the sponsor meter still guards what costs money.
export const pgLimiters =
  (sql: Sql, waitMs = 3_000): LimiterFactory =>
  (name, max) => ({
    async allow(key) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<boolean>((ok) => (timer = setTimeout(() => ok(true), waitMs)));
      const count = sql<{ ok: boolean }[]>`select pinkbunny.minute_hit(${name}, ${key}, ${max}) as ok`.then(
        ([r]) => r?.ok !== false,
        (e: unknown) => {
          console.warn(`limiter ${name}: ${e instanceof Error ? e.message : e}`);
          return true;
        },
      );
      try {
        return await Promise.race([count, late]);
      } finally {
        clearTimeout(timer);
      }
    },
  });
