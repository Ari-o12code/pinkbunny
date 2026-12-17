import { describe, expect, it } from "vitest";
import {
  amountOutMinor,
  approvesTransfers,
  payoutMinor,
  paystackRail,
  railFromEnv,
  simulatedRail,
} from "../src/rails.js";
import { MemoryStore } from "../src/store.js";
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
    expect(amountOutMinor("25", "NGN")).toBe(Math.round((25 - 0.125) * 1398.68 * 100));
    expect(amountOutMinor("2", "GHS")).toBe(Math.round(1.99 * 11.84 * 100));
    expect(amountOutMinor("2.0000000", "TRY")).toBe(amountOutMinor("2", "TRY"));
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
      amount: 14000,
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

describe("Paystack transfer approval", () => {
  const id = "5f0c6a52-6a1e-4f3b-9c1d-2b7e8a9f0c11";
  const amount = payoutMinor("25", "NGN");
  const store = async (over: Partial<Withdrawal> = {}) => {
    const s = new MemoryStore();
    await s.put(withdrawal({ id, ...over }));
    return s;
  };

  it("approves a transfer the anchor is paying, for the exact amount", async () => {
    expect(await approvesTransfers(await store(), { reference: `pinkbunny-${id}`, amount })).toBe(true);
    const event = {
      event: "transfer.approval",
      data: {
        integration: 1,
        transfers: [{ amount, currency: "NGN", reference: `pinkbunny-${id}`, status: "pending" }],
      },
    };
    expect(await approvesTransfers(await store(), event)).toBe(true);
    expect(await approvesTransfers(await store(), { transfers: [{ reference: `pinkbunny-${id}`, amount }] })).toBe(
      true,
    );
  });

  it("approves a payout that completed moments before Paystack asked", async () => {
    const paid = await store({
      status: "completed",
      externalTxId: `pinkbunny-${id}`,
      completedAt: new Date(0).toISOString(),
    });
    expect(await approvesTransfers(paid, { reference: `pinkbunny-${id}`, amount }, 5_000)).toBe(true);
    expect(await approvesTransfers(paid, { reference: `pinkbunny-${id}`, amount: amount - 1 }, 5_000)).toBe(false);
  });

  it("rejects anything else", async () => {
    const s = await store();
    expect(await approvesTransfers(s, { reference: `pinkbunny-${id}`, amount: amount + 1 })).toBe(false);
    expect(await approvesTransfers(s, { reference: "pinkbunny-5f0c6a52-0000-4f3b-9c1d-2b7e8a9f0c11", amount })).toBe(
      false,
    );
    expect(await approvesTransfers(s, { reference: id, amount })).toBe(false);
    expect(await approvesTransfers(s, { transfers: [] })).toBe(false);
    expect(await approvesTransfers(s, null)).toBe(false);
    expect(
      await approvesTransfers(await store({ status: "completed" }), { reference: `pinkbunny-${id}`, amount }),
    ).toBe(false);
    const old = {
      status: "completed" as const,
      externalTxId: `pinkbunny-${id}`,
      completedAt: new Date(0).toISOString(),
    };
    expect(await approvesTransfers(await store(old), { reference: `pinkbunny-${id}`, amount }, 11 * 60_000)).toBe(
      false,
    );
    expect(await approvesTransfers(await store({ currency: "GHS" }), { reference: `pinkbunny-${id}`, amount })).toBe(
      false,
    );
  });
});

describe("test payout cap and balance", () => {
  it("caps naira payouts at 140 NGN and leaves others alone", () => {
    expect(payoutMinor("25", "NGN")).toBe(14000);
    expect(payoutMinor("0.005", "NGN")).toBe(amountOutMinor("0.005", "NGN"));
    expect(payoutMinor("25", "GHS")).toBe(amountOutMinor("25", "GHS"));
  });

  it("reads a low balance as low and a missing permission as unknown", async () => {
    const low = fakePaystack({ "/balance": { status: true, data: [{ currency: "NGN", balance: 15_000 }] } });
    expect(await paystackRail("rk_test_x", low.get).low!("NGN")).toBe(true);
    const ok = fakePaystack({ "/balance": { status: true, data: [{ currency: "NGN", balance: 11_000_000 }] } });
    expect(await paystackRail("rk_test_x", ok.get).low!("NGN")).toBe(false);
    expect(await paystackRail("rk_test_x", fakePaystack({}).get).low!("NGN")).toBe(false);
    expect(await paystackRail("rk_test_x", low.get).low!("GHS")).toBe(false);
  });

  it("pauses naira after Paystack reports a short balance", async () => {
    let t = 0;
    const { get } = fakePaystack({
      "/transferrecipient": { status: true, data: { recipient_code: "RCP_1" } },
      "/transfer": { status: false, message: "Your balance is not enough to fulfil this request" },
    });
    const rail = paystackRail("rk_test_x", get, simulatedRail, () => t);
    await expect(rail.pay(withdrawal())).rejects.toThrow(/balance/);
    expect(await rail.low!("NGN")).toBe(true);
    t += 11 * 60_000;
    expect(await rail.low!("NGN")).toBe(false);
  });
});
