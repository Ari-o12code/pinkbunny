import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { combine, once } from "../src/app.js";

const anchor = new Hono()
  .get("/.well-known/stellar.toml", (c) => c.text("toml"))
  .get("/auth", (c) => c.text("anchor auth"));
const relayer = new Hono().post("/v1/payments", (c) => c.text("relayer payments"));
const app = combine(anchor, relayer);
const call = async (path: string, method = "GET") =>
  (await app.fetch(new Request(`https://pinkbunny.test${path}`, { method }))).text();

describe("combined function", () => {
  it("serves stellar.toml at the domain root", async () => {
    expect(await call("/.well-known/stellar.toml")).toBe("toml");
  });
  it("strips the /anchor and /relayer prefixes", async () => {
    expect(await call("/anchor/auth")).toBe("anchor auth");
    expect(await call("/relayer/v1/payments", "POST")).toBe("relayer payments");
  });
  it("does not expose anchor routes under the relayer", async () => {
    const r = await app.fetch(new Request("https://pinkbunny.test/relayer/auth"));
    expect(r.status).toBe(404);
  });
});

describe("testnet bootstrap", async () => {
  const { Keypair, Horizon, NotFoundError } = await import("@stellar/stellar-sdk");
  const { bootstrapTestnet } = await import("../src/bootstrap.js");
  const { STELLAR } = await import("@cashout/core/src/constants");

  it("funds missing accounts and adds the USDC trustline once", async () => {
    const sponsor = Keypair.random().publicKey();
    const dist = Keypair.random();
    const funded = new Set<string>();
    const submitted: unknown[] = [];
    let trusted = false;
    const horizon = {
      loadAccount: async (id: string) => {
        if (!funded.has(id)) throw new NotFoundError("missing", {});
        const { Account } = await import("@stellar/stellar-sdk");
        const a = new Account(id, "1");
        const balances = trusted ? [{ asset_code: "USDC", asset_issuer: STELLAR.usdcIssuer }] : [];
        return Object.assign(a, { balances });
      },
      submitTransaction: async (tx: unknown) => {
        submitted.push(tx);
        trusted = true;
      },
    } as unknown as InstanceType<typeof Horizon.Server>;
    const get = (async (url: string) => {
      funded.add(new URL(url).searchParams.get("addr")!);
      return new Response("{}");
    }) as typeof fetch;

    await bootstrapTestnet(horizon, sponsor, dist, get);
    expect(funded).toEqual(new Set([sponsor, dist.publicKey()]));
    expect(submitted).toHaveLength(1);
    await bootstrapTestnet(horizon, sponsor, dist, get);
    expect(submitted).toHaveLength(1);
  });
});

describe("health", () => {
  it("reports the database and accounts without detail", async () => {
    const up = combine(new Hono(), new Hono(), { db: async () => 1, accounts: async () => 1 });
    const down = combine(new Hono(), new Hono(), {
      db: async () => {
        throw new Error("password authentication failed");
      },
    });
    const ok = await up.fetch(new Request("https://pinkbunny.test/health"));
    const bad = await down.fetch(new Request("https://pinkbunny.test/health"));
    expect([ok.status, await ok.json()]).toEqual([200, { db: "ok", accounts: "ok" }]);
    expect([bad.status, await bad.json()]).toEqual([503, { db: "unavailable", accounts: "not configured" }]);
  });

  it("funds accounts before serving the anchor, once, and retries after a failure", async () => {
    let calls = 0;
    const accounts = once(async () => {
      calls++;
      if (calls === 1) throw new Error("friendbot 500");
    });
    const anchor = new Hono().get("/x", (c) => c.text("hi"));
    const app = combine(anchor, new Hono(), { accounts });
    const a = await app.fetch(new Request("https://pinkbunny.test/anchor/x"));
    await app.fetch(new Request("https://pinkbunny.test/anchor/x"));
    await app.fetch(new Request("https://pinkbunny.test/anchor/x"));
    expect(await a.text()).toBe("hi");
    expect(calls).toBe(2);
  });
});
