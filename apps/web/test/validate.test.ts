import { describe, expect, it } from "vitest";
import {
  TEST_ACCOUNT,
  accountError,
  amountError,
  defaultAmount,
  feeFor,
  formatFee,
  ngnLimitNote,
  normalizeAccount,
  parseUsdc,
} from "../src/validate";

describe("amounts", () => {
  it("parses plain decimals into base units", () => {
    expect(parseUsdc("25")).toBe(25_000_000n);
    expect(parseUsdc("0.000001")).toBe(1n);
    expect(parseUsdc(" 12.5 ")).toBe(12_500_000n);
  });
  it.each(["", ".", "1.2.3", "1e3", "-5", "0x10", "1.0000001", "1,000", "Infinity", "9".repeat(13)])(
    "refuses %j",
    (s) => expect(parseUsdc(s)).toBeNull(),
  );
  it("enforces the range", () => {
    expect(amountError("0.99")).toMatch(/minimum/);
    expect(amountError("5000.000001")).toMatch(/maximum/);
    expect(amountError("5000")).toBeNull();
  });
  it("keeps naira to 0.1 USDC and says why", () => {
    expect(amountError("0.1", "NGN")).toBeNull();
    expect(amountError("0.11", "NGN")).toMatch(/shared test balance.*0.1 USDC \(about 140 NGN\)/);
    expect(amountError("0.01", "NGN")).toMatch(/minimum is 0.05/);
    expect(ngnLimitNote).toMatch(/0.1 USDC, about 140 NGN/);
  });
  it("starts at 1 USDC, or the naira limit", () => {
    expect(defaultAmount("GHS")).toBe("1");
    expect(defaultAmount("NGN")).toBe("0.1");
  });
  it("rounds the fee up like the contract", () => {
    expect(feeFor(25_000_000n, 50)).toBe(125_000n);
    expect(feeFor(1n, 50)).toBe(1n);
    expect(feeFor(1_000n, 0)).toBe(0n);
  });
});

describe("payout accounts", () => {
  it("accepts each route's format", () => {
    expect(accountError("NGN", "0123 456 789")).toBeNull();
    expect(accountError("GHS", "024-123-4567")).toBeNull();
    expect(accountError("TRY", "tr12 0006 1005 1978 6457 8413 26")).toBeNull();
    expect(accountError("USD", "12345678")).toBeNull();
  });
  it.each([
    ["NGN", "012345678"],
    ["NGN", "01234567890"],
    ["GHS", "12345"],
    ["TRY", "DE89370400440532013000"],
    ["USD", "<script>"],
    ["XXX", "123456"],
  ])("refuses %s %j", (c, s) => expect(accountError(c, s)).not.toBeNull());
  it("normalizes spaces, dashes and case", () => expect(normalizeAccount(" tr-12 34 ")).toBe("TR1234"));
});

describe("formatFee", () => {
  it("rounds to three decimals and marks it", () => {
    expect(formatFee(127_488n)).toBe("~0.127 USDC");
    expect(formatFee(129_500n)).toBe("~0.130 USDC");
  });
  it("shows an exact fee as it is", () => {
    expect(formatFee(125_000n)).toBe("0.125 USDC");
    expect(formatFee(0n)).toBe("0.00 USDC");
  });
  it("never shows a fee below a thousandth as zero", () => {
    expect(formatFee(201n)).toBe("<0.001 USDC");
    expect(formatFee(600n)).toBe("~0.001 USDC");
  });
});

describe("test accounts", () => {
  it("are valid for their own currency", () => {
    for (const [cur, t] of Object.entries(TEST_ACCOUNT)) expect(accountError(cur, t.account), cur).toBeNull();
  });
});
