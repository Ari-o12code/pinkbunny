// Catches up on payments to the distribution account. Used where a stream can't stay open.
import type { Horizon } from "@stellar/stellar-sdk";
import { processPayment, type Payer } from "./payout.js";
import type { Rail } from "./rails.js";
import type { Store } from "./store.js";
import { toIncoming, type PaymentRecord } from "./watch.js";

export type PagedRecord = PaymentRecord & { paging_token: string };

export interface PaymentPages {
  /** Oldest first, after the cursor. */
  after(cursor: string): Promise<PagedRecord[]>;
  latest(): Promise<PagedRecord | undefined>;
}

export function horizonPages(horizon: Horizon.Server, account: string, limit = 200): PaymentPages {
  const base = () => horizon.payments().forAccount(account).join("transactions");
  return {
    after: async (cursor) =>
      (await base().cursor(cursor).order("asc").limit(limit).call()).records as unknown as PagedRecord[],
    latest: async () => ((await base().order("desc").limit(1).call()).records as unknown as PagedRecord[])[0],
  };
}

/** Processes every new payment once. The first run only records where to start. */
export async function syncPayments(
  pages: PaymentPages,
  store: Store,
  account: string,
  rail?: Rail,
  send?: Payer,
  maxPages = 5,
) {
  let cursor = await store.getCursor();
  if (!cursor) {
    const last = await pages.latest();
    await store.setCursor(last?.paging_token ?? "0");
    return 0;
  }
  let done = 0;
  for (let i = 0; i < maxPages; i++) {
    const records = await pages.after(cursor);
    if (records.length === 0) break;
    for (const r of records) {
      const p = toIncoming(r);
      if (p && (await processPayment(store, account, p, rail, undefined, send)) !== "ignored") done++;
      cursor = r.paging_token;
      await store.setCursor(cursor);
    }
  }
  return done;
}

/** Runs fn at most once per interval per instance, sharing a run already in flight. */
export function throttled(fn: () => Promise<unknown>, intervalMs: number, now = () => Date.now()) {
  let last = -Infinity;
  let running: Promise<void> | undefined;
  return async () => {
    if (running) return running;
    if (now() - last < intervalMs) return;
    last = now();
    running = fn()
      .then(() => undefined)
      .finally(() => (running = undefined));
    return running;
  };
}
