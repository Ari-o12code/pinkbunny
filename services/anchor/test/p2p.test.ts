import { describe, expect, it } from "vitest";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { createApp } from "../src/app.js";
import { payoutRefFor, settleP2p, type ChainOrder, type EscrowChain } from "../src/p2p.js";
import { MemoryStore, type Withdrawal } from "../src/store.js";
import type { Rail } from "../src/rails.js";

const BASE = "https://anchor.test";
const HOME = "anchor.test";
const SECRET = "s".repeat(40);
const serverKey = Keypair.random();
const lp = Keypair.random().publicKey();
const user = Keypair.random();
const NOW = Math.floor(Date.now() / 1000) * 1000;

function fakeChain(over: Partial<ChainOrder> = {}) {
  const marked: bigint[] = [];
  let order: ChainOrder | null = null;
  const chain: EscrowChain & { set(o: Partial<ChainOrder>): void; marked: bigint[] } = {
    contract: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY",
    lp,
    marked,
    openedOrder: async (h) => (h === "f".repeat(64) ? null : h === "0".repeat(64) ? "pending" : 3n),
    order: async () => order,
    markPaid: async (id) => (marked.push(id), "mark-hash"),
    set(o) {
      order = { ...(order as ChainOrder), ...o };
    },
  };
  chain.set({
    user: user.publicKey(),
    lp,
    amount: 20_000_000n,
    payoutRef: "",
    deadline: NOW / 1000 + 3600,
    state: "Locked",
    ...over,
  });
  return chain;
}

function rail(pays: string[] = []): Rail {
  return { banks: async () => [], sandbox: () => false, pay: async (w) => (pays.push(w.id), "REF-1") };
}

function setup(chain = fakeChain(), r = rail()) {
  const store = new MemoryStore();
  const app = createApp(
    { homeDomain: HOME, baseUrl: BASE, signingKey: serverKey, jwtSecret: SECRET, distributionAccount: lp },
    { store, loadAccount: async () => null, rail: r, p2p: chain, now: () => NOW },
  );
  return { app, store, chain };
}

async function login(app: ReturnType<typeof setup>["app"]) {
  const c = await app.request(`/auth?account=${user.publicKey()}&home_domain=${HOME}`);
  const tx = TransactionBuilder.fromXDR(((await c.json()) as { transaction: string }).transaction, Networks.TESTNET);
  tx.sign(user);
  const r = await app.request("/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ transaction: tx.toXDR() }),
  });
  return ((await r.json()) as { token: string }).token;
}

const json = (token: string, body?: unknown) => ({
  method: body === undefined ? "GET" : "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function openOrder(s: ReturnType<typeof setup>) {
  const token = await login(s.app);
  const r = await s.app.request("/p2p/orders", json(token, { amount: "0.1", account_number: "1000000001" }));
  expect(r.status).toBe(200);
  const o = (await r.json()) as { id: string; payout_ref: string; lp: string };
  s.chain.set({ payoutRef: o.payout_ref, amount: 1_000_000n });
  return { token, ...o };
}

describe("p2p routes", () => {
  it("publishes the escrow and LP", async () => {
    const info = (await (await setup().app.request("/p2p/info")).json()) as Record<string, unknown>;
    expect(info).toMatchObject({ lp, fee_bps: 50, currencies: ["NGN"] });
    expect(info.contract).toMatch(/^C/);
  });

  it("lists the banks the provider pays", async () => {
    const r = rail([]);
    r.banks = async () => [{ name: "Zenith Bank", code: "057", slug: "zenith" } as never];
    const banks = await (await setup(fakeChain(), r).app.request("/p2p/banks")).json();
    expect(banks).toEqual([{ code: "057", name: "Zenith Bank" }]);
  });

  it("reports a closed route when no escrow is configured", async () => {
    const store = new MemoryStore();
    const app = createApp(
      { homeDomain: HOME, baseUrl: BASE, signingKey: serverKey, jwtSecret: SECRET, distributionAccount: lp },
      { store, loadAccount: async () => null },
    );
    expect(((await (await app.request("/p2p/info")).json()) as { contract: unknown }).contract).toBeNull();
  });

  it("creates an order bound to the payout details, then pays and marks it once locked", async () => {
    const pays: string[] = [];
    const s = setup(fakeChain(), rail(pays));
    const o = await openOrder(s);
    expect(o.lp).toBe(lp);
    expect(o.payout_ref).toBe(payoutRefFor(o.id, undefined, "1000000001"));
    const lock = await s.app.request(`/p2p/orders/${o.id}/lock`, json(o.token, { hash: "a".repeat(64) }));
    expect(lock.status).toBe(200);
    const r = (await (await s.app.request(`/p2p/orders/${o.id}`, json(o.token))).json()) as Record<string, unknown>;
    expect(r).toMatchObject({
      status: "completed",
      order_id: "3",
      chain_state: "Paid",
      external_transaction_id: "REF-1",
    });
    expect(pays).toEqual([o.id]);
    expect(s.chain.marked).toEqual([3n]);
    await s.app.request(`/p2p/orders/${o.id}`, json(o.token));
    expect(pays).toHaveLength(1);
  });

  it("locks an order once and hides it from other accounts", async () => {
    const s = setup();
    const o = await openOrder(s);
    expect((await s.app.request(`/p2p/orders/${o.id}/lock`, json(o.token, { hash: "a".repeat(64) }))).status).toBe(200);
    expect((await s.app.request(`/p2p/orders/${o.id}/lock`, json(o.token, { hash: "b".repeat(64) }))).status).toBe(400);
    const other = Keypair.random();
    const token = (await import("../src/jwt.js")).signJwt(
      { iss: `${BASE}/auth`, sub: other.publicKey(), iat: NOW / 1000, exp: NOW / 1000 + 600, jti: "x" },
      SECRET,
    );
    expect((await s.app.request(`/p2p/orders/${o.id}`, json(token))).status).toBe(404);
  });

  it("keeps P2P orders out of the SEP-24 list", async () => {
    const s = setup();
    const o = await openOrder(s);
    const r = (await (await s.app.request("/sep24/transactions", json(o.token))).json()) as { transactions: unknown[] };
    expect(r.transactions).toHaveLength(0);
  });
});

describe("settleP2p", () => {
  const base = (over: Partial<Withdrawal> = {}): Withdrawal => ({
    id: "11111111-1111-4111-8111-111111111111",
    account: user.publicKey(),
    status: "pending_user_transfer_start",
    amountIn: "2",
    currency: "NGN",
    payoutAccount: "1000000001",
    memo: "m",
    interactiveTokenHash: "",
    interactiveExpires: 0,
    startedAt: new Date(NOW).toISOString(),
    p2p: { payoutRef: "ref", lockTx: "a".repeat(64) },
    ...over,
  });
  const run = async (w: Withdrawal, chain: ReturnType<typeof fakeChain>, pays: string[] = []) => {
    const store = new MemoryStore();
    await store.put(w);
    return settleP2p(w, { store, rail: rail(pays), chain, now: () => NOW });
  };

  it("waits while the lock is unconfirmed and fails a lock that did not open an order", async () => {
    expect((await run(base({ p2p: { payoutRef: "ref", lockTx: "0".repeat(64) } }), fakeChain())).status).toBe(
      "pending_user_transfer_start",
    );
    expect((await run(base({ p2p: { payoutRef: "ref", lockTx: "f".repeat(64) } }), fakeChain())).status).toBe("error");
  });

  it("pays nothing when the order on chain differs", async () => {
    for (const over of [{ amount: 10_000_000n }, { user: Keypair.random().publicKey() }, { payoutRef: "other" }]) {
      const pays: string[] = [];
      const w = await run(base(), fakeChain({ payoutRef: "ref", ...over }), pays);
      expect(w.status).toBe("error");
      expect(pays).toHaveLength(0);
    }
  });

  it("pays nothing close to the deadline, so a refund cannot meet a sent payment", async () => {
    const pays: string[] = [];
    const w = await run(base(), fakeChain({ payoutRef: "ref", deadline: NOW / 1000 + 300 }), pays);
    expect(w.status).toBe("error");
    expect(pays).toHaveLength(0);
  });

  it("retries mark_paid on a later read when it failed after the payout", async () => {
    const chain = fakeChain({ payoutRef: "ref" });
    chain.markPaid = async () => {
      throw new Error("rpc down");
    };
    const store = new MemoryStore();
    const first = await settleP2p(base(), { store, rail: rail(), chain, now: () => NOW });
    expect(first.status).toBe("completed");
    expect(first.p2p?.markTx).toBeUndefined();
    chain.markPaid = async () => "late-hash";
    const second = await settleP2p(first, { store, rail: rail(), chain, now: () => NOW });
    expect(second.p2p).toMatchObject({ markTx: "late-hash", chain: "Paid" });
  });

  it("follows the chain after the payout", async () => {
    const chain = fakeChain({ payoutRef: "ref", state: "Released" });
    const done = base({ status: "completed", p2p: { payoutRef: "ref", orderId: "3", markTx: "m", chain: "Paid" } });
    expect((await run(done, chain)).p2p?.chain).toBe("Released");
  });
});
