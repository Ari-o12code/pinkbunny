import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";
import { MemoryStore, type Withdrawal } from "../src/store.js";
import { syncPayments, throttled, type PagedRecord, type PaymentPages } from "../src/sync.js";
import { fakePayer } from "./fakePayer.js";

const dist = Keypair.random().publicKey();
const user = Keypair.random().publicKey();

const record = (token: string, memo: string, amount = "25.0000000"): PagedRecord => ({
  paging_token: token,
  type: "payment",
  transaction_successful: true,
  transaction_hash: token.padStart(64, "0"),
  from: user,
  to: dist,
  asset_type: "credit_alphanum4",
  asset_code: "USDC",
  asset_issuer: STELLAR.usdcIssuer,
  amount,
  transaction_attr: { memo, memo_type: "text" },
});

const pending = (memo: string): Withdrawal => ({
  id: memo,
  account: user,
  status: "pending_user_transfer_start",
  amountIn: "25",
  memo,
  interactiveTokenHash: "x",
  interactiveExpires: 0,
  startedAt: new Date(0).toISOString(),
});

const fakePages = (all: PagedRecord[], pageSize = 2): PaymentPages => ({
  after: async (cursor) => all.filter((r) => Number(r.paging_token) > Number(cursor)).slice(0, pageSize),
  latest: async () => all.at(-1),
});

describe("payment catch-up", () => {
  it("starts from the newest payment on the first run", async () => {
    const store = new MemoryStore();
    await store.put(pending("m1"));
    expect(await syncPayments(fakePages([record("5", "m1")]), store, dist)).toBe(0);
    expect(await store.getCursor()).toBe("5");
    expect((await store.get("m1"))?.status).toBe("pending_user_transfer_start");
  });

  it("completes matching withdrawals across pages and moves the cursor", async () => {
    const store = new MemoryStore();
    await store.setCursor("1");
    await store.put(pending("m1"));
    await store.put(pending("m2"));
    const pages = fakePages([record("1", "old"), record("2", "m1"), record("3", "noise"), record("4", "m2")]);
    expect(await syncPayments(pages, store, dist)).toBe(2);
    expect((await store.get("m1"))?.status).toBe("completed");
    expect((await store.get("m2"))?.status).toBe("completed");
    expect(await store.getCursor()).toBe("4");
    expect(await syncPayments(pages, store, dist)).toBe(0);
  });

  it("pays out a withdrawal sent as an XLM swap", async () => {
    const store = new MemoryStore();
    await store.setCursor("0");
    await store.put(pending("m1"));
    const swap = { ...record("1", "m1"), type: "path_payment_strict_receive", source_asset_type: "native" };
    expect(await syncPayments(fakePages([swap]), store, dist)).toBe(1);
    expect((await store.get("m1"))?.status).toBe("completed");
  });

  it("sends a short payment back and keeps the request open", async () => {
    const store = new MemoryStore();
    await store.setCursor("0");
    await store.put(pending("m1"));
    const { payer, sent } = fakePayer();
    await syncPayments(fakePages([record("1", "m1", "24.9")]), store, dist, undefined, payer);
    expect(sent).toEqual([`${user}:24.9`]);
    expect((await store.get("m1"))?.status).toBe("pending_user_transfer_start");
  });
});

describe("throttled", () => {
  it("runs once per interval and shares a run in flight", async () => {
    let t = 0;
    let release!: () => void;
    const fn = vi.fn(() => new Promise<void>((r) => (release = r)));
    const run = throttled(fn, 1000, () => t);
    const a = run();
    const b = run();
    release();
    await Promise.all([a, b]);
    expect(fn).toHaveBeenCalledTimes(1);
    t = 500;
    await run();
    expect(fn).toHaveBeenCalledTimes(1);
    t = 1500;
    const c = run();
    release();
    await c;
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
