import { describe, expect, it } from "vitest";
import { explorerUrl } from "../src/chains";
import { steps } from "../src/stages";

const stepOf = (s: string) => ({ account: "connect", bridge: "send", pay: "payout" })[s] ?? s;
const stages = ["connect", "account", "details", "send", "bridge", "pay", "payout"];

describe("steps", () => {
  it("folds stages into four steps", () => {
    expect(steps(stages, 0, stepOf).map((s) => s.key)).toEqual(["connect", "details", "send", "payout"]);
  });

  it("marks a step done only when all its stages are done", () => {
    expect(steps(stages, 4, stepOf).map((s) => s.state)).toEqual(["done", "done", "now", ""]);
    expect(steps(stages, 5, stepOf).map((s) => s.state)).toEqual(["done", "done", "done", "now"]);
    expect(steps(stages, 7, stepOf).every((s) => s.state === "done")).toBe(true);
  });
});

describe("explorer links", () => {
  it("point at each testnet explorer and skip odd hashes", () => {
    expect(explorerUrl("solana", "5".repeat(88))).toContain("cluster=devnet");
    expect(explorerUrl("base", `0x${"a".repeat(64)}`)).toContain("sepolia.basescan.org");
    expect(explorerUrl("stellar", "b".repeat(64))).toContain("stellar.expert/explorer/testnet");
    expect(explorerUrl("stellar", "javascript:alert(1)")).toBeUndefined();
    expect(explorerUrl("mars", "c".repeat(64))).toBeUndefined();
  });
});
