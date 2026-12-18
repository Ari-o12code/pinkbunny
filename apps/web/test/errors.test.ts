import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { AnchorError } from "@cashout/core/src/anchor";
import { UPDATED, userMessage } from "../src/errors";
import { RelayerError } from "../src/services/relayer";
import { UserError } from "../src/userError";

describe("userMessage", () => {
  it("asks for a reload when the site changed under an open tab", () => {
    const stale = new TypeError(
      "Failed to fetch dynamically imported module: https://www.pinkbunny.app/assets/live-x.js",
    );
    expect(userMessage(stale)).toBe(UPDATED);
    expect(userMessage(stale, "connect")).toBe(UPDATED);
    expect(userMessage(stale, "bridge")).not.toBe(UPDATED);
  });

  it("keeps our own plain messages", () => {
    expect(userMessage(new UserError("Not enough devnet USDC in this wallet"), "send")).toBe(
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

  it("never shows a library's own message", () => {
    const viem = Object.assign(new Error("Requested resource not found. Version: viem@2"), { code: -32001 });
    expect(userMessage(viem, "connect")).toBe("Something went wrong. Nothing left your wallet.");
  });

  it("explains wallet prompts by code, however deep", () => {
    const pending = new Error("Already processing connect", { cause: { code: -32002 } });
    expect(userMessage(new Error("wrapped", { cause: pending }), "connect")).toMatch(/already asking you to approve/);
    expect(userMessage(Object.assign(new Error("User rejected"), { code: 4001 }), "send")).toBe(
      "You cancelled in your wallet.",
    );
  });

  it("says when to wait after too many tries", () => {
    expect(userMessage(new RelayerError("Slow down", 429), "pay")).toBe("Too many tries. Wait a minute and try again.");
  });

  it("says the USDC is safe when the hourly fee cover is used up", () => {
    expect(userMessage(new RelayerError("rate limited", 429), "pay")).toMatch(
      /Your USDC is safe, so try again later\.$/,
    );
  });

  it("names a checkout payment", () => {
    expect(userMessage(new RelayerError("submission failed"), "bridge", "Payment")).toMatch(/^Payment didn't finish/);
  });
});

describe("screens", () => {
  const screens = readdirSync("src")
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => [f, readFileSync(join("src", f), "utf8")] as const);

  it("show errors only through userMessage", () => {
    for (const [file, src] of screens) {
      expect(src, file).not.toMatch(/\.message\b|String\(\s*e\s*\)|`\$\{e\}`/);
      for (const m of src.matchAll(/error:\s*([^,}\n]+)/g)) {
        expect(m[1]!.trim(), file).toMatch(/^(""|string|userMessage\()/);
      }
    }
  });
});
