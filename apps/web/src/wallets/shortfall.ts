import { units6ToString } from "@cashout/core/src/amount";
import { LowUsdcError, UserError } from "../userError";

export const TEST_USDC = "https://faucet.circle.com/";

/** The message shown when a wallet holds less USDC than the amount chosen, or null when it holds enough. */
const show = (u: bigint) => String(Number(units6ToString(u)));

export const lowUsdc = (held: bigint, wanted: bigint, network: string) =>
  held < wanted
    ? `This wallet holds ${show(held)} USDC on ${network}, less than the ${show(wanted)} USDC you chose. Add USDC or lower the amount`
    : null;

/** Short of USDC (including USDC to swap XLM for on Stellar) gets the test USDC link; short of gas does not. */
export const shortfallError = (message: string) =>
  message.startsWith("This wallet holds ") ? new LowUsdcError(message) : new UserError(message);

export const lowGas = (coin: string, network: string) =>
  `This wallet needs a little ${coin} on ${network} to pay network fees. Add some, then try again`;
