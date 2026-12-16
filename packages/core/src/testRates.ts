// Placeholder rates for simulated payouts, not market rates.
// Sandbox payouts draw on one shared test balance, so each is capped, in major units.
// 50 NGN is the smallest single transfer Paystack accepts.
export const TEST_PAYOUT_CAP: Readonly<Record<string, number>> = { NGN: 50 };
export const TEST_RATES: Readonly<Record<string, number>> = { USD: 1, NGN: 1530, GHS: 15.2, TRY: 41.8 };
