import { describe, expect, it } from "vitest";
import { ESCROW_FEE_BPS } from "../src/escrow";
import { FEE_BPS, amountOutMinor, feeString, feeUnits, payoutMinor } from "../src/testRates";

describe("test rates and fee", () => {
  it("charges the same fee as the escrow contract", () => {
    expect(FEE_BPS).toBe(ESCROW_FEE_BPS);
    expect(feeUnits(25_000_000n)).toBe(125_000n);
    expect(feeString("25")).toBe("0.1250000");
  });

  it("quotes the payout after the fee, with Stellar's 7 decimals read the same as 6", () => {
    expect(amountOutMinor("2", "GHS")).toBe(Math.round(1.99 * 11.84 * 100));
    expect(amountOutMinor("2.0000000", "GHS")).toBe(amountOutMinor("2", "GHS"));
    expect(payoutMinor("25", "NGN")).toBe(14000);
  });
});
