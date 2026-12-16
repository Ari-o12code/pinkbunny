import { describe, expect, it } from "vitest";
import { amountOutMinor, paystackRail, railFromEnv, simulatedRail } from "../src/rails.js";
import type { Withdrawal } from "../src/store.js";

const withdrawal = (over: Partial<Withdrawal> = {}): Withdrawal => ({
  id: "ABC-123",
  account: "G",
  status: "pending_anchor",
  amountIn: "25",
  currency: "NGN",
  payoutAccount: "0123456789",
  bankCode: "044",
  memo: "m",
  interactiveTokenHash: "",
  interactiveExpires: 0,
  startedAt: new Date(0).toISOString(),
  ...over,
});

type Call = { url: string; method: string; auth: string | null; body: Record<string, unknown> | null };

function fakePaystack(responses: Record<string, unknown>) {
  const calls: Call[] = [];
  const get = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const headers = new Headers(init?.headers);
    calls.push({
      url: u,
      method: init?.method ?? "GET",
      auth: headers.get("authorization"),
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    });
    const key = Object.keys(responses).find((k) => u.includes(k));
    const body = key ? responses[key] : { status: false, message: "not found" };
    return new Response(JSON.stringify(body), { status: key ? 200 : 404 });
  }) as typeof fetch;
  return { calls, get };
}

describe("payout rails", () => {
  it("computes the payout after the fee in minor units", () => {
    expect(amountOutMinor("25", "NGN")).toBe(Math.round((25 - 0.125) * 1530 * 100));
  });

  it("refuses anything but a test key", () => {
    expect(() => paystackRail("sk_live_x")).toThrow(/test key/);
    expect(() => paystackRail("rk_live_x")).toThrow(/test key/);
    expect(() => paystackRail("rk_test_x")).not.toThrow();
    expect(railFromEnv({})).toBe(simulatedRail);
    expect(railFromEnv({ PAYSTACK_SECRET_KEY: "sk_test_x" })).not.toBe(simulatedRail);
  });

  it("lists active Nigerian banks once", async () => {
    const { calls, get } = fakePaystack({
      "/bank?": {
        status: true,
        data: [
          { name: "Access Bank", code: "044", active: true },
          { name: "Gone Bank", code: "000", active: false },
        ],
      },
    });
    const rail = paystackRail("sk_test_x", get);
    expect(await rail.banks("NGN")).toEqual([{ name: "Access Bank", code: "044" }]);
    await rail.banks("NGN");
    expect(calls).toHaveLength(1);
    expect(await rail.banks("GHS")).toEqual([]);
    expect(rail.sandbox("NGN")).toBe(true);
    expect(rail.sandbox("GHS")).toBe(false);
  });

  it("creates a recipient and a transfer for NGN", async () => {
    const { calls, get } = fakePaystack({
      "/transferrecipient": { status: true, data: { recipient_code: "RCP_1" } },
      "/transfer": { status: true, data: { reference: "pinkbunny-abc-123", status: "success" } },
    });
    const ref = await paystackRail("sk_test_x", get).pay(withdrawal());
    expect(ref).toBe("pinkbunny-abc-123");
    expect(calls.map((c) => c.method)).toEqual(["POST", "POST"]);
    expect(calls[0].auth).toBe("Bearer sk_test_x");
    expect(calls[0].body).toMatchObject({
      type: "nuban",
      account_number: "0123456789",
      bank_code: "044",
      currency: "NGN",
    });
    expect(calls[1].body).toMatchObject({
      source: "balance",
      amount: amountOutMinor("25", "NGN"),
      recipient: "RCP_1",
      reference: "pinkbunny-abc-123",
    });
  });

  it("fails clearly on OTP, errors and missing details", async () => {
    const otp = fakePaystack({
      "/transferrecipient": { status: true, data: { recipient_code: "RCP_1" } },
      "/transfer": { status: true, data: { reference: "r", status: "otp" } },
    });
    await expect(paystackRail("sk_test_x", otp.get).pay(withdrawal())).rejects.toThrow(/OTP/);
    const down = fakePaystack({});
    await expect(paystackRail("sk_test_x", down.get).pay(withdrawal())).rejects.toThrow(/paystack/);
    await expect(paystackRail("sk_test_x", down.get).pay(withdrawal({ bankCode: undefined }))).rejects.toThrow(
      /missing/,
    );
  });

  it("simulates other currencies", async () => {
    const { calls, get } = fakePaystack({});
    expect(await paystackRail("sk_test_x", get).pay(withdrawal({ currency: "GHS" }))).toMatch(/^SIMULATED-/);
    expect(calls).toHaveLength(0);
  });
});
