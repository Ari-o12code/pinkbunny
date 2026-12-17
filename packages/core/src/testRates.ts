// Fixed reference rates for simulated payouts, not live quotes.
// Taken Dec 2026: CBN official NGN (Dec 17), Bank of Ghana interbank GHS (Dec 14), market TRY (Dec 16).
export const TEST_RATES: Readonly<Record<string, number>> = { USD: 1, NGN: 1398.68, GHS: 11.84, TRY: 51.27 };
export const RATES_AS_OF = "Dec 2026";

// Sandbox payouts draw on one shared test balance, so each is capped, in major units.
// 140 NGN covers the 0.1 USDC naira limit. 50 NGN is the smallest transfer Paystack accepts.
export const TEST_PAYOUT_CAP: Readonly<Record<string, number>> = { NGN: 140 };

/** Cash-out fee, 0.5%, the same as the escrow contract's test setting. */
export const FEE_BPS = 50;

const units6 = (usdc: string) => {
  const m = /^(\d+)(?:\.(\d*))?$/.exec(usdc.trim());
  if (!m) throw new Error(`bad USDC amount: ${usdc}`);
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0").slice(0, 6));
};

/** Fee in USDC base units, rounded up as the escrow contract does. */
export const feeUnits = (units: bigint, bps = FEE_BPS) => (units * BigInt(bps) + 9_999n) / 10_000n;

/** Payout in minor units (kobo, pesewas, kuruş, cents) after the fee, at the reference rate. */
export function amountOutMinor(amountIn: string, currency: string): number {
  const u = units6(amountIn);
  return Math.round((Number(u - feeUnits(u)) / 1e6) * TEST_RATES[currency] * 100);
}

/** What a test payout sends in minor units, after the cap. */
export function payoutMinor(amountIn: string, currency: string): number {
  const cap = TEST_PAYOUT_CAP[currency];
  const out = amountOutMinor(amountIn, currency);
  return cap === undefined ? out : Math.min(out, cap * 100);
}

/** Fee as a USDC string with 7 decimals, for SEP-24 amount_fee. */
export const feeString = (amountIn: string) => (Number(feeUnits(units6(amountIn))) / 1e6).toFixed(7);
