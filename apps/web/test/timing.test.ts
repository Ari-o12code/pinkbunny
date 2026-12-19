import { describe, expect, it } from "vitest";
import { formatDuration, ranFast, transferTiming } from "../src/services/timing";

describe("transferTiming", () => {
  it("times a bridged cash-out from the burn", () => {
    const t = transferTiming({ connect: 0, details: 5_000, send: 60_000, bridge: 70_000, pay: 85_000 }, 101_000);
    expect(t).toEqual({ toStellar: 15_000, total: 31_000 });
  });
  it("ends a P2P run when the LP marks it paid", () => {
    const t = transferTiming({ bridge: 0, lock: 20_000, payout: 25_000, confirm: 90_000 }, 400_000);
    expect(t).toEqual({ toStellar: 20_000, total: 90_000 });
  });
  it("times a Stellar wallet payment with no bridge", () => {
    expect(transferTiming({ connect: 0, pay: 3_000 }, 9_000)).toEqual({ toStellar: undefined, total: 6_000 });
  });
  it("ends a bridged checkout at the mint", () => {
    expect(transferTiming({ send: 0, bridge: 4_000 }, 18_000)).toEqual({ toStellar: 14_000, total: 14_000 });
  });
  it("needs a money stage", () => {
    expect(transferTiming({ connect: 0 }, 1)).toBeNull();
  });
});

describe("formatDuration", () => {
  it.each([
    [400, "1 second"],
    [14_600, "15 seconds"],
    [60_000, "1 min"],
    [130_000, "2 min 10 s"],
  ])("%i ms", (ms, text) => expect(formatDuration(ms)).toBe(text));
});

describe("ranFast", () => {
  it("shows the speeding bunny for Stellar and held sends, and for bridges only on CCTP Fast", () => {
    expect(ranFast(false, "native")).toBe(true);
    expect(ranFast(false, "held")).toBe(true);
    expect(ranFast(true, "bridge")).toBe(true);
    expect(ranFast(false, "bridge")).toBe(false);
  });
});
