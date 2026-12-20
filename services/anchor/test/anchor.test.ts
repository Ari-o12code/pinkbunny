import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, TransactionBuilder, WebAuth } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";
import { deadline } from "@cashout/core/src/deadline";
import { createApp, shownUsdc, type Signer } from "../src/app.js";
import { signJwt, verifyJwt } from "../src/jwt.js";
import { processPayment } from "../src/payout.js";
import { toIncoming } from "../src/watch.js";
import { MemoryStore } from "../src/store.js";
import { payoutMinor, type Rail } from "../src/rails.js";
import { fakePayer } from "./fakePayer.js";

const BASE = "https://anchor.test";
const HOME = "anchor.test";
const SECRET = "s".repeat(40);
const serverKey = Keypair.random();
const dist = Keypair.random().publicKey();

function setup(accounts: Record<string, { signers: Signer[]; medThreshold: number }> = {}, rail?: Rail) {
  const store = new MemoryStore();
  const app = createApp(
    { homeDomain: HOME, baseUrl: BASE, signingKey: serverKey, jwtSecret: SECRET, distributionAccount: dist },
    { store, loadAccount: async (id) => accounts[id] ?? null, rail },
  );
  return { app, store };
}

const sign = (xdr: string, ...keys: Keypair[]) => {
  const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
  keys.forEach((k) => tx.sign(k));
  return tx.toXDR();
};

async function challenge(app: ReturnType<typeof setup>["app"], account: string) {
  const r = await app.request(`/auth?account=${account}&home_domain=${HOME}`);
  expect(r.status).toBe(200);
  return ((await r.json()) as { transaction: string }).transaction;
}

const exchange = (app: ReturnType<typeof setup>["app"], transaction: string) =>
  app.request("/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ transaction }),
  });

async function login(app: ReturnType<typeof setup>["app"], user: Keypair) {
  const r = await exchange(app, sign(await challenge(app, user.publicKey()), user));
  expect(r.status).toBe(200);
  return ((await r.json()) as { token: string }).token;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("stellar.toml", () => {
  it("publishes the signing key, endpoints and testnet USDC", async () => {
    const t = await (await setup().app.request("/.well-known/stellar.toml")).text();
    expect(t).toContain(`SIGNING_KEY="${serverKey.publicKey()}"`);
    expect(t).toContain(`WEB_AUTH_ENDPOINT="${BASE}/auth"`);
    expect(t).toContain(`TRANSFER_SERVER_SEP0024="${BASE}/sep24"`);
    expect(t).toContain(`issuer="${STELLAR.usdcIssuer}"`);
  });
});

describe("SEP-10", () => {
  it("issues a token for a signed challenge, once", async () => {
    const { app } = setup();
    const user = Keypair.random();
    const signed = sign(await challenge(app, user.publicKey()), user);
    const r = await exchange(app, signed);
    const { token } = (await r.json()) as { token: string };
    expect(verifyJwt(token, SECRET, `${BASE}/auth`)?.sub).toBe(user.publicKey());
    expect((await exchange(app, signed)).status).toBe(400);
  });

  it("refuses a challenge signed by someone else", async () => {
    const { app } = setup();
    const user = Keypair.random();
    expect((await exchange(app, sign(await challenge(app, user.publicKey()), Keypair.random()))).status).toBe(400);
    expect((await exchange(app, await challenge(app, user.publicKey()))).status).toBe(400);
  });

  it("refuses a challenge we did not issue", async () => {
    const { app } = setup();
    const user = Keypair.random();
    const forged = WebAuth.buildChallengeTx(Keypair.random(), user.publicKey(), HOME, 300, Networks.TESTNET, HOME);
    expect((await exchange(app, sign(forged, user))).status).toBe(400);
  });

  it("refuses an expired challenge", async () => {
    const { app } = setup();
    const user = Keypair.random();
    const signed = sign(await challenge(app, user.publicKey()), user);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 301_000);
    expect((await exchange(app, signed)).status).toBe(400);
  });

  it("uses an existing account's signers, not its master key", async () => {
    const user = Keypair.random();
    const cosigner = Keypair.random();
    const { app } = setup({
      [user.publicKey()]: {
        signers: [
          { key: user.publicKey(), weight: 0 },
          { key: cosigner.publicKey(), weight: 1 },
        ],
        medThreshold: 1,
      },
    });
    expect((await exchange(app, sign(await challenge(app, user.publicKey()), user))).status).toBe(400);
    expect((await exchange(app, sign(await challenge(app, user.publicKey()), cosigner))).status).toBe(200);
  });

  it("validates the request and rate-limits it", async () => {
    const { app } = setup();
    expect((await app.request("/auth?account=GBAD")).status).toBe(400);
    const g = Keypair.random().publicKey();
    expect((await app.request(`/auth?account=${g}&home_domain=evil.test`)).status).toBe(400);
    const codes = [];
    for (let i = 0; i < 22; i++) codes.push((await app.request(`/auth?account=${g}`)).status);
    expect(codes).toContain(429);
  });

  it("asks the wallet to try again when a lookup stalls", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = createApp(
      { homeDomain: HOME, baseUrl: BASE, signingKey: serverKey, jwtSecret: SECRET, distributionAccount: dist },
      {
        store: new MemoryStore(),
        loadAccount: () => deadline(new Promise(() => undefined), 20, "horizon.loadAccount"),
      },
    );
    const user = Keypair.random();
    const r = await exchange(app, sign(await challenge(app, user.publicKey()), user));
    expect(r.status).toBe(503);
  });

  it("refuses a short JWT secret", () =>
    expect(() =>
      createApp(
        { homeDomain: HOME, baseUrl: BASE, signingKey: serverKey, jwtSecret: "short", distributionAccount: dist },
        { store: new MemoryStore(), loadAccount: async () => null },
      ),
    ).toThrow());
});

const auth = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const start = (app: ReturnType<typeof setup>["app"], token: string, body: object = { asset_code: "USDC" }) =>
  app.request("/sep24/transactions/withdraw/interactive", {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify(body),
  });

describe("SEP-24 withdraw", () => {
  it("needs a valid, unexpired token", async () => {
    const { app } = setup();
    const user = Keypair.random();
    expect((await start(app, "nope")).status).toBe(403);
    const t = Math.floor(Date.now() / 1000);
    const old = signJwt({ iss: `${BASE}/auth`, sub: user.publicKey(), iat: t - 2000, exp: t - 1000, jti: "x" }, SECRET);
    expect((await start(app, old)).status).toBe(403);
    const other = signJwt(
      { iss: `${BASE}/auth`, sub: user.publicKey(), iat: t, exp: t + 60, jti: "x" },
      "o".repeat(40),
    );
    expect((await start(app, other)).status).toBe(403);
  });

  it("checks the asset, amount and account", async () => {
    const { app } = setup();
    const user = Keypair.random();
    const token = await login(app, user);
    expect((await start(app, token, { asset_code: "XLM" })).status).toBe(400);
    expect((await start(app, token, { asset_code: "USDC", amount: "9000" })).status).toBe(400);
    expect((await start(app, token, { asset_code: "USDC", amount: "1e3" })).status).toBe(400);
    expect((await start(app, token, { asset_code: "USDC", account: Keypair.random().publicKey() })).status).toBe(400);
  });

  it("prefills the form from destination_asset and account details", async () => {
    const { app } = setup();
    const token = await login(app, Keypair.random());
    const asset = { asset_code: "USDC" };
    expect((await start(app, token, { ...asset, destination_asset: "iso4217:EUR" })).status).toBe(400);
    expect((await start(app, token, { ...asset, bank_account_number: "0123456789" })).status).toBe(400);
    const wrong = { ...asset, destination_asset: "iso4217:NGN", bank_account_number: "12" };
    expect((await start(app, token, wrong)).status).toBe(400);
    const ok = { ...asset, amount: "10", destination_asset: "iso4217:NGN", bank_account_number: "0123 456 789" };
    const { url } = (await (await start(app, token, ok)).json()) as { url: string };
    const html = await (await app.request(url.replace(BASE, ""))).text();
    expect(html).toContain('<input type="hidden" name="currency" value="NGN">');
    expect(html).toContain('value="0123456789"');
    expect(html).not.toContain('<select name="currency"');
  });

  it("shows only the chosen currency's fields and hints", async () => {
    const { app } = setup();
    const token = await login(app, Keypair.random());
    const ghs = { asset_code: "USDC", amount: "1", destination_asset: "iso4217:GHS" };
    const { url } = (await (await start(app, token, ghs)).json()) as { url: string };
    const path = url.replace(BASE, "");
    const html = await (await app.request(path)).text();
    expect(html).toContain("Mobile money number");
    expect(html).toContain("Ghana mobile number");
    for (const other of ["NUBAN", "IBAN", "Zenith", "naira", "bank_code"]) expect(html).not.toContain(other);
    const form = new URLSearchParams({ amount: "1", currency: "NGN", payout_account: "0123456789" });
    const r = await app.request(path, { method: "POST", body: form });
    expect(r.status).toBe(400);
  });

  it("answers a status read even while catching up on payments is slow", async () => {
    const store = new MemoryStore();
    const app = createApp(
      { homeDomain: HOME, baseUrl: BASE, signingKey: serverKey, jwtSecret: SECRET, distributionAccount: dist },
      { store, loadAccount: async () => null, sync: () => new Promise(() => undefined), syncWaitMs: 20 },
    );
    const token = await login(app, Keypair.random());
    const { id } = (await (await start(app, token, { asset_code: "USDC", amount: "1" })).json()) as { id: string };
    const r = await app.request(`/sep24/transaction?id=${id}`, { headers: auth(token) });
    expect(r.status).toBe(200);
  });

  it("takes a prefilled US dollar withdrawal at the 1:1 reference rate", async () => {
    const { app } = setup();
    const token = await login(app, Keypair.random());
    const usd = {
      asset_code: "USDC",
      amount: "25",
      destination_asset: "iso4217:USD",
      bank_account_number: "123456789",
    };
    const res = await start(app, token, usd);
    expect(res.status).toBe(200);
    const { url, id } = (await res.json()) as { url: string; id: string };
    const path = url.replace(BASE, "");
    const html = await (await app.request(path)).text();
    expect(html).toContain('<input type="hidden" name="currency" value="USD">');
    expect(html).toContain('value="123456789"');
    const form = new URLSearchParams({ amount: "25", currency: "USD", payout_account: "123456789" });
    const done = await (await app.request(path, { method: "POST", body: form })).text();
    expect(done).toContain("You receive <strong>24.88 USD</strong>");
    const view = await app.request(`/sep24/transaction?id=${id}`, { headers: auth(token) });
    const { transaction } = (await view.json()) as { transaction: Record<string, string> };
    expect(transaction.status).toBe("pending_user_transfer_start");
    expect(transaction.amount_out).toBe("24.88");
    expect(transaction.amount_out_asset).toBe("iso4217:USD");
  });

  it("runs the interactive form once and keeps each user's withdrawals private", async () => {
    const { app, store } = setup();
    const user = Keypair.random();
    const token = await login(app, user);
    const { url, id } = (await (await start(app, token, { asset_code: "USDC", amount: "25" })).json()) as {
      url: string;
      id: string;
    };
    const path = url.replace(BASE, "");
    const page = await app.request(path);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
    const action = (await page.text()).match(/<form method="post" action="([^"]+)"/)![1].replaceAll("&amp;", "&");
    const mounted = new URL(`https://pinkbunny.test/anchor${path}`);
    expect(new URL(action, mounted).href).toBe(mounted.href);
    expect((await app.request(path.replace(/token=.*/, "token=wrong"))).status).toBe(403);

    const post = (fields: Record<string, string>) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
      });
    const bad = await post({ amount: "25", currency: "NGN", payout_account: "<script>alert(1)</script>" });
    expect(bad.status).toBe(400);
    const html = await bad.text();
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");

    const over = await post({ amount: "25", currency: "NGN", payout_account: "0123 456 789" });
    expect(over.status).toBe(400);
    expect(await over.text()).toContain("Naira test payouts go up to 0.1 USDC");

    const ok = await post({ amount: "25", currency: "GHS", payout_account: "024 123 4567" });
    expect(ok.status).toBe(200);
    const done = await ok.text();
    expect(done).toContain("Our fee 0.125 USDC (0.5%)");
    expect(done).toContain("You receive <strong>294.52 GHS</strong>");
    expect((await post({ amount: "25", currency: "GHS", payout_account: "0241234567" })).status).toBe(403);

    const view = await app.request(`/sep24/transaction?id=${id}`, { headers: auth(token) });
    const { transaction } = (await view.json()) as { transaction: Record<string, string> };
    expect(transaction.status).toBe("pending_user_transfer_start");
    expect(transaction.withdraw_anchor_account).toBe(dist);
    expect(transaction.amount_fee).toBe("0.1250000");
    expect(JSON.stringify(transaction)).not.toContain("0241234567");

    const stranger = await login(app, Keypair.random());
    expect((await app.request(`/sep24/transaction?id=${id}`, { headers: auth(stranger) })).status).toBe(404);
    const list = (await (await app.request("/sep24/transactions", { headers: auth(stranger) })).json()) as {
      transactions: unknown[];
    };
    expect(list.transactions).toEqual([]);

    const w = (await store.get(id))!;
    const pay = { txHash: "ab", from: user.publicKey(), to: dist, assetCode: "USDC", assetIssuer: STELLAR.usdcIssuer };
    expect(await processPayment(store, dist, { ...pay, amount: "25.0000000", memo: "other", memoType: "text" })).toBe(
      "ignored",
    );
    expect(
      await processPayment(store, dist, { ...pay, assetIssuer: dist, amount: "25", memo: w.memo, memoType: "text" }),
    ).toBe("ignored");
    expect(await processPayment(store, dist, { ...pay, amount: "25.0000000", memo: w.memo, memoType: "text" })).toBe(
      "completed",
    );
    const settled = (await store.get(id))!;
    expect(settled.status).toBe("completed");
    expect(settled.externalTxId).toMatch(/^SIMULATED-/);
    expect(await processPayment(store, dist, { ...pay, amount: "25", memo: w.memo, memoType: "text" })).toBe("ignored");
  });

  it("sends a wrong payment back to its sender once and leaves the request open", async () => {
    const { app, store } = setup();
    for (const wrong of [{ amount: "24.9" }, { from: Keypair.random().publicKey() }]) {
      const user = Keypair.random();
      const token = await login(app, user);
      const { url, id } = (await (await start(app, token)).json()) as { url: string; id: string };
      await app.request(url.replace(BASE, ""), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ amount: "25", currency: "GHS", payout_account: "0241234567" }).toString(),
      });
      const w = (await store.get(id))!;
      const { payer: send, sent } = fakePayer();
      const p = {
        txHash: `cd${id}`,
        from: user.publicKey(),
        to: dist,
        assetCode: "USDC",
        assetIssuer: STELLAR.usdcIssuer,
      };
      const payment = { ...p, amount: "25", memo: w.memo, memoType: "text", ...wrong };
      expect(await processPayment(store, dist, payment, undefined, undefined, send)).toBe("refunded");
      expect(await processPayment(store, dist, payment, undefined, undefined, send)).toBe("ignored");
      expect(sent).toEqual([`${payment.from}:${payment.amount}`]);
      expect((await store.get(id))!.status).toBe("pending_user_transfer_start");
    }
  });
});

describe("bank payout rail", () => {
  it("asks for a listed bank and pays through the rail", async () => {
    const paid: string[] = [];
    const rail: Rail = {
      banks: async (cur) => (cur === "NGN" ? [{ name: "Test Bank", code: "044" }] : []),
      sandbox: (cur) => cur === "NGN",
      pay: async (w) => (paid.push(`${w.bankCode}:${w.payoutAccount}`), "ref-1"),
    };
    const { app, store } = setup({}, rail);
    const user = Keypair.random();
    const token = await login(app, user);
    const { url, id } = (await (await start(app, token)).json()) as { url: string; id: string };
    const path = url.replace(BASE, "");
    expect(await (await app.request(path)).text()).toContain("Test Bank");
    expect(await (await app.request(path)).text()).toContain("account 1000000001");
    const post = (body: Record<string, string>) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(body).toString(),
      });
    const base = { amount: "0.1", currency: "NGN", payout_account: "0123456789" };
    expect((await post({ ...base, bank_code: "999" })).status).toBe(400);
    expect((await post({ ...base, bank_code: "044" })).status).toBe(200);

    const view = await app.request(`/sep24/transaction?id=${id}`, { headers: auth(token) });
    expect(((await view.json()) as { transaction: { message: string } }).transaction.message).toContain("sandbox");

    const w = (await store.get(id))!;
    const pay = { txHash: "ef", from: user.publicKey(), to: dist, assetCode: "USDC", assetIssuer: STELLAR.usdcIssuer };
    expect(await processPayment(store, dist, { ...pay, amount: "0.1", memo: w.memo, memoType: "text" }, rail)).toBe(
      "completed",
    );
    expect(paid).toEqual(["044:0123456789"]);
    expect((await store.get(id))!.externalTxId).toBe("ref-1");
  });

  it("settles a failed payout by asking the provider, never paying twice", async () => {
    const cases = [
      { sent: "unknown", status: "error", result: "held", refunds: 0 },
      { sent: "sent", status: "completed", result: "completed", refunds: 0 },
      { sent: "not_sent", status: "refunded", result: "refunded", refunds: 1 },
    ] as const;
    for (const c of cases) {
      let pays = 0;
      const rail: Rail = {
        banks: async () => [],
        sandbox: () => false,
        pay: async () => {
          pays++;
          throw new Error("down");
        },
        sent: async () => c.sent,
      };
      const { app, store } = setup({}, rail);
      const user = Keypair.random();
      const token = await login(app, user);
      const { url, id } = (await (await start(app, token)).json()) as { url: string; id: string };
      await app.request(url.replace(BASE, ""), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ amount: "25", currency: "GHS", payout_account: "0241234567" }).toString(),
      });
      const w = (await store.get(id))!;
      const { payer: send, sent: refunds } = fakePayer();
      const pay = {
        txHash: "aa",
        from: user.publicKey(),
        to: dist,
        assetCode: "USDC",
        assetIssuer: STELLAR.usdcIssuer,
      };
      const payment = { ...pay, amount: "25", memo: w.memo, memoType: "text" };
      const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await processPayment(store, dist, payment, rail, undefined, send)).toBe(c.result);
      expect(await processPayment(store, dist, payment, rail, undefined, send)).toBe("ignored");
      quiet.mockRestore();
      expect(pays).toBe(1);
      expect(refunds).toEqual(c.refunds ? [`${user.publicKey()}:25`] : []);
      expect((await store.get(id))!.status).toBe(c.status);
    }
  });
});

describe("server errors", () => {
  it("show the branded page on the payout form and a plain error on the API, with no internals", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, store } = setup();
    store.get = async () => {
      throw new Error("db.get timed out at pooler.internal:6543");
    };
    const pageRes = await app.request("/sep24/webapp/9b1e2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d?token=x");
    expect(pageRes.status).toBe(500);
    const body = await pageRes.text();
    expect(body).toContain("Something went wrong");
    expect(body).toContain("PinkBunny");
    expect(body).not.toContain("pooler");
    const statusRes = await app.request("/sep24/status/9b1e2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d");
    expect(await statusRes.text()).toContain("Something went wrong");
    vi.restoreAllMocks();
  });
});

describe("payment watcher", () => {
  const base = {
    type: "payment",
    transaction_successful: true,
    transaction_hash: "ab".repeat(32),
    from: Keypair.random().publicKey(),
    to: dist,
    asset_code: "USDC",
    asset_issuer: STELLAR.usdcIssuer,
    amount: "10.0000000",
    transaction_attr: { memo: "m1", memo_type: "text" },
  };

  it("maps a plain payment with its memo", () => {
    expect(toIncoming(base)).toMatchObject({ to: dist, amount: "10.0000000", memo: "m1", memoType: "text" });
  });

  it.each(["path_payment_strict_receive", "path_payment_strict_send"])("maps a %s by what arrives", (type) => {
    const swap = { ...base, type, amount: "0.1000000", source_amount: "0.0451052", source_asset_type: "native" };
    expect(toIncoming(swap)).toMatchObject({ assetCode: "USDC", amount: "0.1000000", memo: "m1" });
  });

  it.each([
    ["account merge", { type: "account_merge" }],
    ["failed tx", { transaction_successful: false }],
    ["native asset", { asset_code: undefined, asset_issuer: undefined, asset_type: "native" }],
  ])("ignores a %s", (_, patch) => {
    expect(toIncoming({ ...base, ...patch })).toBeNull();
  });
});

describe("Paystack transfer approval route", () => {
  it("approves a transfer in flight and rejects others", async () => {
    const { app, store } = setup();
    const id = "9b1e2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d";
    await store.put({
      id,
      account: "G",
      status: "pending_anchor",
      amountIn: "10",
      currency: "NGN",
      memo: "m",
      interactiveTokenHash: "",
      interactiveExpires: 0,
      startedAt: new Date(0).toISOString(),
    });
    const approve = (body: unknown) =>
      app.request("/paystack/approve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const amount = payoutMinor("10", "NGN");
    expect((await approve({ reference: `pinkbunny-${id}`, amount })).status).toBe(200);
    expect((await approve({ reference: `pinkbunny-${id}`, amount: amount * 2 })).status).toBe(400);
    expect((await app.request("/paystack/approve", { method: "POST", body: "nope" })).status).toBe(400);
  });
});

describe("low naira balance", () => {
  it("tells the user and refuses new naira payouts", async () => {
    const rail: Rail = {
      banks: async () => [{ name: "Test Bank", code: "044" }],
      sandbox: (cur) => cur === "NGN",
      pay: async () => "ref",
      low: async (cur) => cur === "NGN",
    };
    const { app } = setup({}, rail);
    const token = await login(app, Keypair.random());
    const { url } = (await (await start(app, token)).json()) as { url: string };
    const path = url.replace(BASE, "");
    expect(await (await app.request(path)).text()).toContain("test balance is low");
    const body = new URLSearchParams({
      amount: "0.1",
      currency: "NGN",
      payout_account: "1000000001",
      bank_code: "044",
    });
    const res = await app.request(path, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    expect(res.status).toBe(400);
  });
});

describe("one payout per deposit", () => {
  it("pays once when two syncs see the same payment", async () => {
    const store = new MemoryStore();
    const user = Keypair.random().publicKey();
    await store.put({
      id: "w1",
      account: user,
      status: "pending_user_transfer_start",
      amountIn: "5",
      currency: "GHS",
      memo: "memo-1",
      interactiveTokenHash: "",
      interactiveExpires: 0,
      startedAt: new Date(0).toISOString(),
    });
    let paid = 0;
    const rail: Rail = { banks: async () => [], sandbox: () => false, pay: async () => `ref-${++paid}` };
    const pay = {
      txHash: "cd",
      from: user,
      to: dist,
      assetCode: "USDC",
      assetIssuer: STELLAR.usdcIssuer,
      amount: "5",
      memo: "memo-1",
      memoType: "text",
    };
    const results = await Promise.all([processPayment(store, dist, pay, rail), processPayment(store, dist, pay, rail)]);
    expect(results.sort()).toEqual(["completed", "ignored"]);
    expect(paid).toBe(1);
  });
});

describe("shownUsdc", () => {
  it("rounds to three decimals and marks rounded amounts", () => {
    expect(shownUsdc("24.997500")).toBe("~24.998");
    expect(shownUsdc("24.9970000")).toBe("24.997");
    expect(shownUsdc("25")).toBe("25");
    expect(shownUsdc("100.000000")).toBe("100");
  });
});
