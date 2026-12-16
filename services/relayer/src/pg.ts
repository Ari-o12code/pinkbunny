// Postgres-backed replay guard and sponsor meter, shared by every serverless instance.
import type { Sql } from "postgres";
import { DEFAULT_LIMITS, SponsorPolicyError, sponsorCost, type Meter, type Replay } from "@cashout/core";

export const pgReplay = (sql: Sql): Replay => ({
  async claim(key) {
    const rows = await sql`insert into pinkbunny.relayed (key) values (${key}) on conflict do nothing returning key`;
    return rows.length === 1;
  },
  async release(key) {
    await sql`delete from pinkbunny.relayed where key = ${key}`;
  },
});

// One locked database call checks the client's hour and the day's budget, then records the spend.
export const pgMeter = (sql: Sql, limits = DEFAULT_LIMITS): Meter => ({
  async charge(clientId, kind, feeStroops) {
    const cost = sponsorCost(kind, feeStroops);
    const [r] = await sql<{ result: string }[]>`
      select pinkbunny.sponsor_charge(${clientId}, ${cost}, ${limits.perClientPerHour}, ${limits.dailyBudgetStroops}) as result`;
    if (r?.result !== "ok") throw new SponsorPolicyError(r?.result ?? "meter unavailable");
  },
});
