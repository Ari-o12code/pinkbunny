// Postgres-backed replay guard and sponsor meter, shared by every serverless instance.
import type { Sql } from "postgres";
import { DEFAULT_LIMITS, SponsorPolicyError, countsPerHour, sponsorCost, type Meter, type Replay } from "@cashout/core";
import { MAX_TRIES, type PendingMints } from "./app.js";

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
  async charge(clientId, kind, feeStroops, perHour = limits.perClientPerHour) {
    const cost = sponsorCost(kind, feeStroops);
    const [r] =
      kind === "account"
        ? await sql<{ result: string }[]>`
          select pinkbunny.sponsor_open(${clientId}, ${cost}, ${limits.accountsPerClientPerDay}, ${limits.accountBudgetStroops}) as result`
        : countsPerHour(kind)
          ? await sql<{ result: string }[]>`
          select pinkbunny.sponsor_charge(${clientId}, ${cost}, ${perHour}, ${limits.dailyBudgetStroops}) as result`
          : await sql<
              { result: string }[]
            >`select pinkbunny.sponsor_spend(${cost}, ${limits.dailyBudgetStroops}) as result`;
    if (r?.result !== "ok") throw new SponsorPolicyError(r?.result ?? "meter unavailable");
  },
});

export const pgPending = (sql: Sql): PendingMints => ({
  async add(m) {
    await sql`insert into pinkbunny.pending_mints (tx_hash, source_domain, recipient)
      values (${m.txHash}, ${m.sourceDomain}, ${m.recipient}) on conflict do nothing`;
  },
  async due(limit) {
    await sql`delete from pinkbunny.pending_mints where tries >= ${MAX_TRIES} or created_at < now() - interval '2 days'`;
    const rows = await sql<{ tx_hash: string; source_domain: number; recipient: string }[]>`
      select tx_hash, source_domain, recipient from pinkbunny.pending_mints
      order by tries, created_at limit ${limit}`;
    return rows.map((r) => ({ txHash: r.tx_hash, sourceDomain: r.source_domain, recipient: r.recipient }));
  },
  async tried(txHash) {
    await sql`update pinkbunny.pending_mints set tries = tries + 1 where tx_hash = ${txHash}`;
  },
  async done(txHash) {
    await sql`delete from pinkbunny.pending_mints where tx_hash = ${txHash}`;
  },
  async claimSweep(gapSecs) {
    const [r] = await sql<{ ok: boolean }[]>`select pinkbunny.claim_sweep(${gapSecs}) as ok`;
    return r?.ok === true;
  },
});
