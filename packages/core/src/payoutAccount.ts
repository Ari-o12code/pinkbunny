// Payout account formats, shared by the site and the anchor. Spaces and dashes are ignored.
const RULES: Record<string, { re: RegExp; hint: string }> = {
  NGN: { re: /^\d{10}$/, hint: "a 10-digit NUBAN account number" },
  GHS: { re: /^(?:233|0)\d{9}$/, hint: "a Ghana mobile number, like 0241234567" },
  TRY: { re: /^TR\d{24}$/, hint: "a Turkish IBAN, like TR followed by 24 digits" },
  USD: { re: /^\d{4,17}$/, hint: "an account number of 4 to 17 digits" },
};

export const PAYOUT_CURRENCIES = Object.keys(RULES);

export const normalizeAccount = (s: string) => s.replace(/[\s-]/g, "").toUpperCase();

export function accountError(currency: string, s: string): string | null {
  const rule = RULES[currency];
  if (!rule) return "This payout route is not available";
  return rule.re.test(normalizeAccount(s)) ? null : `Enter ${rule.hint}`;
}

export const accountHint = (currency: string) => RULES[currency]?.hint ?? "";
