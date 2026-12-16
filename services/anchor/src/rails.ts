// Payout rails. Paystack test mode sends NGN to a Nigerian bank; every other payout is simulated.
import { randomBytes } from "node:crypto";
import { TEST_RATES } from "@cashout/core/src/testRates";
import type { Store, Withdrawal } from "./store.js";

export interface Bank {
  name: string;
  code: string;
}

export interface Rail {
  /** Banks to pick from for this currency, or none if the account number is enough. */
  banks(currency: string): Promise<Bank[]>;
  /** True when this currency goes through a provider's sandbox rather than a simulation. */
  sandbox(currency: string): boolean;
  /** Sends the payout and returns the provider's reference. */
  pay(w: Withdrawal): Promise<string>;
}

export const FEE_BPS = 50;

/** Paystack documents this Zenith Bank account for test transfer recipients. */
export const PAYSTACK_TEST_ACCOUNT = { bankCode: "057", account: "1000000001" };

/** Payout in minor units (kobo, pesewas, kuruş) after the fee, at the placeholder test rate. */
export function amountOutMinor(amountIn: string, currency: string): number {
  const a = Number(amountIn);
  const fee = Math.ceil(a * FEE_BPS) / 10_000;
  return Math.round((a - fee) * TEST_RATES[currency] * 100);
}

export const simulatedRail: Rail = {
  banks: async () => [],
  sandbox: () => false,
  pay: async () => `SIMULATED-${randomBytes(6).toString("hex")}`,
};

const PAYSTACK = "https://api.paystack.co";
const REFERENCE = /^pinkbunny-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const reference = (w: Withdrawal) => `pinkbunny-${w.id}`.toLowerCase();

/**
 * Paystack transfer approval: every transfer in the payload must be one this anchor is paying right now,
 * for the exact amount. Paystack posts the payload it was sent; a bulk payload carries a transfers list.
 */
export async function approvesTransfers(store: Store, payload: unknown): Promise<boolean> {
  const body = payload as { transfers?: unknown };
  const items = Array.isArray(body?.transfers) ? body.transfers : [payload];
  if (items.length === 0 || items.length > 50) return false;
  for (const item of items) {
    const { reference: ref, amount } = (item ?? {}) as { reference?: unknown; amount?: unknown };
    const id = typeof ref === "string" ? REFERENCE.exec(ref)?.[1] : undefined;
    const w = id && (await store.get(id));
    if (!w || w.status !== "pending_anchor" || w.currency !== "NGN" || !w.amountIn) return false;
    if (Number(amount) !== amountOutMinor(w.amountIn, "NGN")) return false;
  }
  return true;
}

export function paystackRail(secret: string, get: typeof fetch = fetch, fallback: Rail = simulatedRail): Rail {
  // Test mode only: a legacy secret key or a restricted key.
  if (!/^(sk|rk)_test_/.test(secret)) throw new Error("PAYSTACK_SECRET_KEY must be a test key");
  let banks: Promise<Bank[]> | undefined;

  const call = async <T>(path: string, body?: unknown): Promise<T> => {
    const r = await get(`${PAYSTACK}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = (await r.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: T };
    if (!r.ok || !j.status || j.data === undefined)
      throw new Error(`paystack ${path.split("?")[0]}: ${j.message ?? r.status}`);
    return j.data;
  };

  return {
    banks: (currency) => {
      if (currency !== "NGN") return fallback.banks(currency);
      banks ??= call<{ name: string; code: string; active?: boolean }[]>("/bank?country=nigeria&currency=NGN")
        .then((list) => list.filter((b) => b.active !== false).map(({ name, code }) => ({ name, code })))
        .catch((e: unknown) => {
          banks = undefined;
          console.error(`paystack bank list failed: ${(e as Error).message}`);
          throw e;
        });
      return banks;
    },
    sandbox: (currency) => currency === "NGN",
    pay: async (w) => {
      if (w.currency !== "NGN") return fallback.pay(w);
      if (!w.bankCode || !w.payoutAccount || !w.amountIn) throw new Error("missing bank details");
      const { recipient_code } = await call<{ recipient_code: string }>("/transferrecipient", {
        type: "nuban",
        name: "PinkBunny customer",
        account_number: w.payoutAccount,
        bank_code: w.bankCode,
        currency: "NGN",
      });
      const t = await call<{ reference: string; status: string }>("/transfer", {
        source: "balance",
        amount: amountOutMinor(w.amountIn, "NGN"),
        recipient: recipient_code,
        reference: reference(w),
        reason: "PinkBunny cash-out",
      });
      if (t.status === "otp")
        throw new Error("paystack transfer needs OTP; turn off transfer OTP for the test integration");
      return t.reference;
    },
  };
}

/** Paystack test mode when PAYSTACK_SECRET_KEY is set, simulated otherwise. */
export function railFromEnv(env: Record<string, string | undefined>): Rail {
  return env.PAYSTACK_SECRET_KEY ? paystackRail(env.PAYSTACK_SECRET_KEY) : simulatedRail;
}
