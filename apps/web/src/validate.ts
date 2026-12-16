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

/** Fee rounded up, as the escrow contract does. */
export const feeFor = (units: bigint, bps: number) => (units * BigInt(bps) + 9_999n) / 10_000n;

export const formatUsdc = (units: bigint) => (Number(units) / 10 ** USDC_DECIMALS).toFixed(2);

export function amountError(s: string): string | null {
  const u = parseUsdc(s);
  if (u === null) return "Enter an amount like 25 or 25.50";
  if (u < MIN_SEND) return "The minimum is 1 USDC";
  if (u > MAX_SEND) return "The maximum on testnet is 5,000 USDC";
  return null;
}

// Digits only after spaces and dashes are removed. Formats per rail and currency.
const ACCOUNT_RULES: Record<string, { re: RegExp; hint: string }> = {
  NGN: { re: /^\d{10}$/, hint: "a 10-digit NUBAN account number" },
  GHS: { re: /^(?:233|0)\d{9}$/, hint: "a Ghana mobile number, like 0241234567" },
  TRY: { re: /^TR\d{24}$/, hint: "a Turkish IBAN, like TR followed by 24 digits" },
  USD: { re: /^\d{4,17}$/, hint: "an account number of 4 to 17 digits" },
};

export const normalizeAccount = (s: string) => s.replace(/[\s-]/g, "").toUpperCase();

export function accountError(currency: string, s: string): string | null {
  const rule = ACCOUNT_RULES[currency];
  if (!rule) return "This payout route is not available";
  return rule.re.test(normalizeAccount(s)) ? null : `Enter ${rule.hint}`;
}

export const accountHint = (currency: string) => ACCOUNT_RULES[currency]?.hint ?? "";
