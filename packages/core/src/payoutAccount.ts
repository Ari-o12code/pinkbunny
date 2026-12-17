// Payout account formats, shared by the site and the anchor. Spaces and dashes are ignored.
const RULES: Record<string, { re: RegExp; hint: string; example: string }> = {
  NGN: { re: /^\d{10}$/, hint: "a 10-digit NUBAN account number", example: "0123456789" },
  GHS: { re: /^(?:233|0)\d{9}$/, hint: "a Ghana mobile number, like 0241234567", example: "0241234567" },
  TRY: {
    re: /^TR\d{24}$/,
    hint: "a Turkish IBAN, like TR followed by 24 digits",
    example: "TR33 0006 1005 1978 6457 8413 26",
  },
  USD: { re: /^\d{4,17}$/, hint: "an account number of 4 to 17 digits", example: "123456789" },
};

export const PAYOUT_CURRENCIES = Object.keys(RULES);

export const normalizeAccount = (s: string) => s.replace(/[\s-]/g, "").toUpperCase();

export function accountError(currency: string, s: string): string | null {
  const rule = RULES[currency];
  if (!rule) return "This payout route is not available";
  return rule.re.test(normalizeAccount(s)) ? null : `Enter ${rule.hint}`;
}

export const accountHint = (currency: string) => RULES[currency]?.hint ?? "";
export const accountExample = (currency: string) => RULES[currency]?.example ?? "";

/** Accounts that work on each test rail. Users can still enter their own test accounts. */
export const TEST_ACCOUNT: Record<string, { account: string; bank?: string }> = {
  NGN: { account: "1000000001", bank: "Zenith Bank" },
  GHS: { account: "0241234567" },
  TRY: { account: "TR330006100519786457841326" },
  USD: { account: "123456789" },
};
