// Postgres store for the hosted anchor. Tables live in the pinkbunny schema, which the Supabase API does not expose.
import type { Sql } from "postgres";
import type { Status, Store, Withdrawal } from "./store.js";

export class PgStore implements Store {
  private readonly sql: Sql;
  private readonly cursorKey: string;
  constructor(sql: Sql, cursorKey = "anchor-payments") {
    this.sql = sql;
    this.cursorKey = cursorKey;
  }

  async useChallenge(hash: string, expires: number) {
    await this.sql`delete from pinkbunny.challenges where expires_at < now()`;
    const rows = await this.sql`
      insert into pinkbunny.challenges (hash, expires_at) values (${hash}, ${new Date(expires)})
      on conflict do nothing returning hash`;
    return rows.length === 1;
  }

  async put(w: Withdrawal) {
    const data = this.sql.json(w as unknown as Parameters<Sql["json"]>[0]);
    await this.sql`
      insert into pinkbunny.withdrawals (id, account, memo, data) values (${w.id}, ${w.account}, ${w.memo}, ${data})
      on conflict (id) do update set data = excluded.data, updated_at = now()`;
  }

  async claim(w: Withdrawal, from: Status) {
    const data = this.sql.json(w as unknown as Parameters<Sql["json"]>[0]);
    const rows = await this.sql`
      update pinkbunny.withdrawals set data = ${data}, updated_at = now()
      where id = ${w.id} and data->>'status' = ${from} returning id`;
    return rows.length === 1;
  }

  async get(id: string) {
    const [r] = await this.sql<{ data: Withdrawal }[]>`select data from pinkbunny.withdrawals where id = ${id}`;
    return r?.data;
  }

  async byAccount(account: string) {
    const rows = await this.sql<{ data: Withdrawal }[]>`
      select data from pinkbunny.withdrawals where account = ${account} order by updated_at desc limit 100`;
    return rows.map((r) => r.data);
  }

  async byMemo(memo: string) {
    const [r] = await this.sql<{ data: Withdrawal }[]>`select data from pinkbunny.withdrawals where memo = ${memo}`;
    return r?.data;
  }

  async getCursor() {
    const [r] = await this.sql<
      { cursor: string }[]
    >`select cursor from pinkbunny.cursors where key = ${this.cursorKey}`;
    return r?.cursor;
  }

  async setCursor(cursor: string) {
    await this.sql`
      insert into pinkbunny.cursors (key, cursor) values (${this.cursorKey}, ${cursor})
      on conflict (key) do update set cursor = excluded.cursor`;
  }
}
