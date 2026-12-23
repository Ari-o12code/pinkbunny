// Form checks. Amounts stay in USDC base units (6 decimals) so no float drift.
export const USDC_DECIMALS = 6;

/** "12.5" to 12_500_000n, or null if it is not a plain decimal with up to 6 places. */
export function parseUsdc(s: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{0,6}))?$/.exec(s.trim());
  if (!m) return null;
  return BigInt(m[1]) * 10n ** BigInt(USDC_DECIMALS) + BigInt((m[2] ?? "").padEnd(USDC_DECIMALS, "0"));
}

export { feeUnits as feeFor } from "@cashout/core/src/testRates";
import { TEST_RATES } from "@cashout/core/src/testRates";
import { SERVER_MIN, limitsFor } from "@cashout/core/src/limits";

/** Up to 6 decimals, at least 2, so a 0.125 fee is not shown as 0.13. */
export const formatUsdc = (units: bigint) =>
  (Number(units) / 10 ** USDC_DECIMALS).toFixed(USDC_DECIMALS).replace(/(\.\d\d\d*?)0+$/, "$1");

/** A fee for display: three decimals, with ~ when rounded, or "<0.001" when it rounds to zero. */
export function formatFee(units: bigint): string {
  const step = 1000n;
  const rounded = ((units + step / 2n) / step) * step;
  if (rounded === units) return `${formatUsdc(units)} USDC`;
  if (rounded === 0n) return "<0.001 USDC";
  return `~${(Number(rounded) / 10 ** USDC_DECIMALS).toFixed(3)} USDC`;
}

const units = (usdc: number) => BigInt(Math.round(usdc * 10 ** USDC_DECIMALS));

/** What to start the amount at for a payout currency. */
export const defaultAmount = (currency?: string) => String(Math.min(1, limitsFor(currency).max));

const ngnMax = () => Math.round(limitsFor("NGN").max * TEST_RATES.NGN).toLocaleString("en-US");

export const ngnLimitNote = `Naira test payouts go up to ${limitsFor("NGN").max} USDC, about ${ngnMax()} NGN.`;

export function amountError(s: string, currency?: string): string | null {
  const u = parseUsdc(s);
  if (u === null) return "Enter an amount like 1 or 0.5";
  const { min, max } = limitsFor(currency);
  if (currency === "NGN" && u > units(max)) {
    return `Naira payouts come from a shared test balance, so each one is kept to ${max} USDC (about ${ngnMax()} NGN) at most`;
  }
  if (u < units(min)) return `The minimum is ${min} USDC`;
  if (u > units(max)) return `The maximum on testnet is ${max.toLocaleString("en-US")} USDC`;
  return null;
}

const show = (u: bigint) => String(Number(u) / 10 ** USDC_DECIMALS);

/** Waiting USDC to the cent of a cent, never more than what is held. */
export const heldUnits = (held: number) => BigInt(Math.floor(held * 10 ** USDC_DECIMALS + 1e-3));

/** The largest payout of waiting USDC this currency takes in one go. */
export const heldPayout = (held: number, currency?: string) => {
  const all = heldUnits(held);
  const max = units(limitsFor(currency).max);
  return all > max ? max : all;
};

/** Checks for paying out waiting USDC: any amount the servers take, up to what is held and the currency's maximum. */
export function heldAmountError(s: string, currency: string | undefined, held: number): string | null {
  const u = parseUsdc(s);
  if (u === null) return "Enter an amount like 1 or 0.5";
  const all = heldUnits(held);
  const min = units(SERVER_MIN);
  if (all < min) return `Payouts start at ${SERVER_MIN} USDC. Send from a wallet to add to your waiting USDC`;
  if (u > all) return `You have ${show(all)} USDC waiting`;
  if (u < min) return `The minimum is ${SERVER_MIN} USDC`;
  const { max } = limitsFor(currency);
  if (u > units(max))
    return currency === "NGN"
      ? `Naira payouts are kept to ${max} USDC each on testnet. Pay ${max} now and the rest stays waiting`
      : `The maximum on testnet is ${max.toLocaleString("en-US")} USDC`;
  return null;
}

export {
  TEST_ACCOUNT,
  accountError,
  accountExample,
  accountHint,
  normalizeAccount,
} from "@cashout/core/src/payoutAccount";
