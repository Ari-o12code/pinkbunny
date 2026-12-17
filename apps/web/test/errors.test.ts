import { describe, expect, it } from "vitest";
import { AnchorError } from "@cashout/core/src/anchor";
import { userMessage } from "../src/errors";
import { RelayerError } from "../src/services/relayer";

describe("userMessage", () => {
  it("keeps our own plain messages", () => {
    expect(userMessage(new Error("Not enough devnet USDC in this wallet"), "send")).toBe(
      "Not enough devnet USDC in this wallet",
    );
  });

  it("hides server detail once funds moved", () => {
    expect(userMessage(new RelayerError("submission failed", 502), "pay")).toBe(
      "Payout didn't finish. Your USDC is safe, so try again to send it.",
    );
  });

  it("hides server detail before funds moved", () => {
    expect(userMessage(new AnchorError("withdrawal not started (500)", 500), "details")).toBe(
      "Something went wrong. Nothing left your wallet.",
    );
    expect(userMessage(new TypeError("Failed to fetch"), "connect")).toBe(
      "Something went wrong. Nothing left your wallet.",
    );
  });

  it("says when to wait after too many tries", () => {
    expect(userMessage(new RelayerError("Slow down", 429), "pay")).toBe("Too many tries. Wait a minute and try again.");
  });

  it("names a checkout payment", () => {
    expect(userMessage(new RelayerError("submission failed"), "bridge", "Payment")).toMatch(/^Payment didn't finish/);
  });
});
