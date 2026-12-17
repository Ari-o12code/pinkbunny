// Form checks. Amounts stay in USDC base units (6 decimals) so no float drift.
export const USDC_DECIMALS = 6;
export const MIN_SEND = 1_000_000n; // 1 USDC
export const MAX_SEND = 5_000_000_000n; // 5,000 USDC

/** "12.5" to 12_500_000n, or null if it is not a plain decimal with up to 6 places. */
export function parseUsdc(s: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{0,6}))?$/.exec(s.trim());
  if (!m) return null;
  return BigInt(m[1]) * 10n ** BigInt(USDC_DECIMALS) + BigInt((m[2] ?? "").padEnd(USDC_DECIMALS, "0"));
}

export { feeUnits as feeFor } from "@cashout/core/src/testRates";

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

export function amountError(s: string): string | null {
  const u = parseUsdc(s);
  if (u === null) return "Enter an amount like 25 or 25.50";
  if (u < MIN_SEND) return "The minimum is 1 USDC";
  if (u > MAX_SEND) return "The maximum on testnet is 5,000 USDC";
  return null;
}

export { accountError, accountExample, accountHint, normalizeAccount } from "@cashout/core/src/payoutAccount";
