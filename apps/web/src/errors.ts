// One plain line for people. Server and library details stay out of the page.
import { AnchorError } from "@cashout/core/src/anchor";
import { RelayerError } from "./services/relayer";

const MOVED = new Set(["bridge", "pay", "lock", "payout", "confirm"]);

const plain = (e: unknown): e is Error =>
  e instanceof Error &&
  !(e instanceof RelayerError || e instanceof AnchorError || e instanceof TypeError || e instanceof SyntaxError) &&
  /^[A-Z]/.test(e.message);

export function userMessage(e: unknown, stage?: string, what = "Payout"): string {
  if (plain(e)) return e.message;
  if ((e as { status?: number } | null)?.status === 429) return "Too many tries. Wait a minute and try again.";
  return stage && MOVED.has(stage)
    ? `${what} didn't finish. Your USDC is safe, so try again to send it.`
    : "Something went wrong. Nothing left your wallet.";
}
