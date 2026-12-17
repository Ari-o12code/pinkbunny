import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { MemoryStore, type Withdrawal } from "../src/store.js";
import { processPayment } from "../src/payout.js";
import { recover, UNPAID_TTL_MS } from "../src/recover.js";
import { simulatedRail, type Rail } from "../src/rails.js";
import type { ChainOrder, EscrowChain } from "../src/p2p.js";
import { STELLAR } from "@cashout/core/src/constants";
import { fakePayer } from "./fakePayer.js";

const dist = Keypair.random().publicKey();
const user = Keypair.random().publicKey();
const NOW = Date.parse("2026-12-17T12:00:00Z");
const now = () => NOW;

const withdrawal = (id: string, over: Partial<Withdrawal> = {}): Withdrawal => ({
  id,
  account: user,
  status: "pending_user_transfer_start",
  amountIn: "0.1",
  memo: id,
  interactiveTokenHash: "x",
  interactiveExpires: 0,
  startedAt: new Date(NOW - 60_000).toISOString(),
  ...over,
});

describe("recover", () => {
  it("expires requests nobody paid for, and leaves newer ones and locked P2P orders", async () => {
    const store = new MemoryStore();
    const old = new Date(NOW - UNPAID_TTL_MS - 1).toISOString();
    await store.put(withdrawal("stale", { startedAt: old }));
    await store.put(withdrawal("fresh"));
    await store.put(withdrawal("locked", { startedAt: old, p2p: { payoutRef: "r", lockTx: "t" } }));
    expect((await recover({ store, rail: simulatedRail, now })).expired).toBe(1);
    expect((await store.get("stale"))?.status).toBe("expired");
    expect((await store.get("fresh"))?.status).toBe("pending_user_transfer_start");
    expect((await store.get("locked"))?.status).toBe("pending_user_transfer_start");
  });

  it("refunds a late payment to an expired request once", async () => {
    const store = new MemoryStore();
    await store.put(withdrawal("w1", { status: "expired" }));
    const { payer, sent } = fakePayer();
    const p = { txHash: "late", from: user, to: dist, assetCode: "USDC", assetIssuer: STELLAR.usdcIssuer };
    const payment = { ...p, amount: "0.1", memo: "w1", memoType: "text" };
    expect(await processPayment(store, dist, payment, simulatedRail, now, payer)).toBe("refunded");
    expect(await processPayment(store, dist, payment, simulatedRail, now, payer)).toBe("ignored");
    await recover({ store, rail: simulatedRail, send: payer, now });
    expect(sent).toEqual([`${user}:0.1`]);
  });

  it.each([
    ["accepts", false],
    ["rejects", true],
  ])(
    "never sends a refund twice when the first submit timed out after landing (network %s a repeat)",
    async (_, rejectRepeat) => {
      const store = new MemoryStore();
      const failing: Rail = {
        ...simulatedRail,
        pay: async () => Promise.reject(new Error("down")),
        sent: async () => "not_sent",
      };
      await store.put(withdrawal("w1"));
      const { payer, sent, failNext } = fakePayer({ rejectRepeat });
      failNext();
      const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const p = { txHash: "pay1", from: user, to: dist, assetCode: "USDC", assetIssuer: STELLAR.usdcIssuer };
      expect(
        await processPayment(store, dist, { ...p, amount: "0.1", memo: "w1", memoType: "text" }, failing, now, payer),
      ).toBe("held");
      quiet.mockRestore();
      expect((await store.get("w1"))?.status).toBe("error");
      await recover({ store, rail: failing, send: payer, now });
      await recover({ store, rail: failing, send: payer, now });
      expect(sent).toEqual([`${user}:0.1`]);
      expect((await store.get("w1"))?.status).toBe("refunded");
      expect(await store.openRefunds()).toEqual([]);
    },
  );

  it("never builds a second refund while the first can still land", async () => {
    const store = new MemoryStore();
    const failing: Rail = {
      ...simulatedRail,
      pay: async () => Promise.reject(new Error("down")),
      sent: async () => "not_sent",
    };
    await store.put(withdrawal("w1"));
    const { payer, sent, stallNext } = fakePayer();
    stallNext();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const p = { txHash: "pay1", from: user, to: dist, assetCode: "USDC", assetIssuer: STELLAR.usdcIssuer };
    await processPayment(store, dist, { ...p, amount: "0.1", memo: "w1", memoType: "text" }, failing, now, payer);
    quiet.mockRestore();
    expect(sent).toEqual([]);
    await recover({ store, rail: failing, send: payer, now });
    await recover({ store, rail: failing, send: payer, now });
    expect(sent).toEqual([`${user}:0.1`]);
    expect((await store.get("w1"))?.status).toBe("refunded");
  });

  it("waits, and builds no other refund, while the network can't say if the first landed", async () => {
    const store = new MemoryStore();
    const failing: Rail = {
      ...simulatedRail,
      pay: async () => Promise.reject(new Error("down")),
      sent: async () => "not_sent",
    };
    await store.put(withdrawal("w1"));
    const { payer, sent, stallNext } = fakePayer();
    stallNext();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const p = { txHash: "pay1", from: user, to: dist, assetCode: "USDC", assetIssuer: STELLAR.usdcIssuer };
    await processPayment(store, dist, { ...p, amount: "0.1", memo: "w1", memoType: "text" }, failing, now, payer);
    quiet.mockRestore();
    const unsure = { ...payer, landed: async () => "unknown" as const };
    await recover({ store, rail: failing, send: unsure, now });
    expect((await store.get("w1"))?.status).toBe("error");
    await recover({ store, rail: failing, send: payer, now });
    expect(sent).toEqual([`${user}:0.1`]);
    expect((await store.get("w1"))?.status).toBe("refunded");
  });

  it("completes a failed payout the provider did send, without a refund", async () => {
    const store = new MemoryStore();
    await store.put(withdrawal("w1", { status: "error", stellarTxId: "pay1" }));
    const { payer, sent } = fakePayer();
    const rail: Rail = { ...simulatedRail, sent: async () => "sent" };
    expect((await recover({ store, rail, send: payer, now })).payouts).toBe(1);
    expect((await store.get("w1"))?.status).toBe("completed");
    expect(sent).toEqual([]);
  });

  it("refunds a locked P2P order once its deadline passes, and leaves a paid one", async () => {
    const store = new MemoryStore();
    const lp = Keypair.random().publicKey();
    const orders = new Map<bigint, ChainOrder>([
      [1n, { user, lp, amount: 1_000_000n, payoutRef: "r", deadline: NOW / 1000 - 1, state: "Locked" }],
      [2n, { user, lp, amount: 1_000_000n, payoutRef: "r", deadline: NOW / 1000 - 1, state: "Paid" }],
    ]);
    const refunded: bigint[] = [];
    const chain: EscrowChain = {
      contract: "C",
      lp,
      openedOrder: async () => null,
      order: async (id) => orders.get(id) ?? null,
      markPaid: async () => "m",
      refund: async (id) => {
        refunded.push(id);
        orders.set(id, { ...orders.get(id)!, state: "Refunded" });
        return "r";
      },
    };
    await store.put(withdrawal("a", { status: "error", p2p: { payoutRef: "r", orderId: "1", chain: "Locked" } }));
    await store.put(
      withdrawal("b", { status: "pending_anchor", p2p: { payoutRef: "r", orderId: "2", chain: "Paid" } }),
    );
    await recover({ store, rail: simulatedRail, chain, now });
    await recover({ store, rail: simulatedRail, chain, now });
    expect(refunded).toEqual([1n]);
    expect((await store.get("a"))?.status).toBe("refunded");
    expect((await store.get("b"))?.status).not.toBe("refunded");
  });
});
