// One plain line for people. Server, wallet and library details stay out of the page.
import { UserError } from "./userError";

const MOVED = new Set(["bridge", "pay", "lock", "payout", "confirm"]);

const WALLET: Record<number, string> = {
  4001: "You cancelled in your wallet.",
  [-32002]: "Your wallet is already asking you to approve. Open it, approve, then try again.",
};

// Wallet libraries wrap the provider's error, so look down the cause chain for its code.
function walletCode(e: unknown): number | undefined {
  for (let x = e, i = 0; x && i < 5; x = (x as { cause?: unknown }).cause, i++) {
    const code = (x as { code?: unknown }).code;
    if (typeof code === "number" && code in WALLET) return code;
  }
  return undefined;
}

// Browsers word a failed lazy load differently. It means the site changed under an open tab.
const STALE = /dynamically imported module|importing a module script failed|failed to fetch dynamically/i;
export const UPDATED = "PinkBunny was just updated. Reload the page and try again.";

export function userMessage(e: unknown, stage?: string, what = "Payout"): string {
  if (e instanceof UserError) return e.message;
  if (!(stage && MOVED.has(stage)) && STALE.test(String((e as { message?: unknown } | null)?.message ?? "")))
    return UPDATED;
  const code = walletCode(e);
  if (code !== undefined) return WALLET[code]!;
  const limited = e as { status?: number; message?: string } | null;
  if (limited?.status === 429 && (limited.message === "rate limited" || limited.message === "daily budget spent"))
    return "You've sent a lot of transfers for now. Your USDC is safe, so try again later.";
  if (limited?.status === 429) return "Too many tries. Wait a minute and try again.";
  return stage && MOVED.has(stage)
    ? `${what} didn't finish. Your USDC is safe, so try again to send it.`
    : "Something went wrong. Nothing left your wallet.";
}
