// Payout rails. Paystack test mode sends NGN to a Nigerian bank; every other payout is simulated.
import { randomBytes } from "node:crypto";
import { TEST_PAYOUT_CAP, TEST_RATES } from "@cashout/core/src/testRates";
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
  /** True when the provider balance for this currency is too low to take new payouts. */
  low?(currency: string): Promise<boolean>;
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

/** What the payout sends in minor units, after the test cap. */
export function payoutMinor(amountIn: string, currency: string): number {
  const cap = TEST_PAYOUT_CAP[currency];
  const out = amountOutMinor(amountIn, currency);
  return cap === undefined ? out : Math.min(out, cap * 100);
}

export const simulatedRail: Rail = {
  banks: async () => [],
  sandbox: () => false,
  pay: async () => `SIMULATED-${randomBytes(6).toString("hex")}`,
};

const PAYSTACK = "https://api.paystack.co";
const REFERENCE = /^pinkbunny-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const reference = (w: Withdrawal) => `pinkbunny-${w.id}`.toLowerCase();

// Paystack asks for approval after the transfer call returns, so the payout may already read completed.
const APPROVAL_WINDOW_MS = 10 * 60_000;

/**
 * Paystack transfer approval: every transfer in the payload must be one this anchor is paying or just paid,
 * for the exact amount. Paystack posts an event whose data.transfers lists the transfers it is about to send.
 */
export async function approvesTransfers(store: Store, payload: unknown, now = Date.now()): Promise<boolean> {
  const body = payload as { transfers?: unknown; data?: { transfers?: unknown } };
  const list = body?.data?.transfers ?? body?.transfers;
  const items = Array.isArray(list) ? list : [payload];
  if (items.length === 0 || items.length > 50) return false;
  for (const item of items) {
    const { reference: ref, amount } = (item ?? {}) as { reference?: unknown; amount?: unknown };
    const id = typeof ref === "string" ? REFERENCE.exec(ref)?.[1] : undefined;
    const w = id && (await store.get(id));
    if (!w || w.currency !== "NGN" || !w.amountIn) return false;
    const justPaid =
      w.status === "completed" && w.externalTxId === ref && now - Date.parse(w.completedAt ?? "") < APPROVAL_WINDOW_MS;
    if (w.status !== "pending_anchor" && !justPaid) return false;
    if (Number(amount) !== payoutMinor(w.amountIn, "NGN")) return false;
  }
  return true;
}

// Below this many capped payouts' worth, the form stops taking new NGN cash-outs.
const LOW_BALANCE_PAYOUTS = 20;
const LOW_HOLD_MS = 10 * 60_000;
const BALANCE_TTL_MS = 60_000;

export function paystackRail(
  secret: string,
  get: typeof fetch = fetch,
  fallback: Rail = simulatedRail,
  now: () => number = Date.now,
): Rail {
  // Test mode only: a legacy secret key or a restricted key.
  if (!/^(sk|rk)_test_/.test(secret)) throw new Error("PAYSTACK_SECRET_KEY must be a test key");
  let banks: Promise<Bank[]> | undefined;
  let lowUntil = 0;
  let balance: { at: number; kobo: Promise<number> } | undefined;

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

  // A key without balance access reads as unknown, never as low.
  const ngnBalance = () => {
    if (!balance || now() - balance.at > BALANCE_TTL_MS)
      balance = {
        at: now(),
        kobo: call<{ currency: string; balance: number }[]>("/balance")
          .then((list) => list.find((b) => b.currency === "NGN")?.balance ?? Infinity)
          .catch(() => Infinity),
      };
    return balance.kobo;
  };

  return {
    low: async (currency) =>
      currency === "NGN" &&
      (now() < lowUntil || (await ngnBalance()) < LOW_BALANCE_PAYOUTS * (TEST_PAYOUT_CAP.NGN ?? 0) * 100),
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
        amount: payoutMinor(w.amountIn, "NGN"),
        recipient: recipient_code,
        reference: reference(w),
        reason: "PinkBunny cash-out",
      }).catch((e: unknown) => {
        if (/balance/i.test((e as Error).message)) lowUntil = now() + LOW_HOLD_MS;
        throw e;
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
