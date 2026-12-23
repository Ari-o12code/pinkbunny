import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RunError } from "../src/RunError";
import { LowUsdcError, UserError } from "../src/userError";
import { lowGas, lowUsdc, shortfallError, TEST_USDC } from "../src/wallets/shortfall";

describe("test USDC link", () => {
  it("marks a USDC shortfall, and not a gas shortfall", () => {
    expect(shortfallError(lowUsdc(0n, 1_000_000n, "Solana devnet")!)).toBeInstanceOf(LowUsdcError);
    const gas = shortfallError(lowGas("SOL", "Solana devnet"));
    expect(gas).toBeInstanceOf(UserError);
    expect(gas).not.toBeInstanceOf(LowUsdcError);
  });

  it("shows the faucet link beside a USDC shortfall only", () => {
    const low = renderToStaticMarkup(<RunError error="This wallet holds 0 USDC" faucet />);
    expect(low).toContain(`href="${TEST_USDC}"`);
    expect(low).toContain("Get test USDC");
    expect(low).toContain('rel="noopener noreferrer"');
    const other = renderToStaticMarkup(<RunError error="Something went wrong. Nothing left your wallet." />);
    expect(other).toBe('<p class="err">Something went wrong. Nothing left your wallet.</p>');
  });

  it("points at Circle's faucet", () => {
    expect(new URL(TEST_USDC).host).toBe("faucet.circle.com");
  });
});
