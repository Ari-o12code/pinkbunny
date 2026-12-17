// Cash-out limits in USDC. Naira payouts draw on one shared test balance, so they stay small.
export interface Limits {
  min: number;
  max: number;
}
export const LIMITS: Limits = { min: 1, max: 5000 };
export const NGN_LIMITS: Limits = { min: 0.05, max: 0.1 };
export const limitsFor = (currency?: string): Limits => (currency === "NGN" ? NGN_LIMITS : LIMITS);

/** The servers accept a little under the smallest minimum, since Circle's fee comes out before Stellar. */
export const SERVER_MIN = 0.04;
