import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROUTES } from "../src/routes";
import { amountError } from "../src/validate";

describe("widget demo page", () => {
  it("locks only amounts the chosen route accepts on testnet", () => {
    const html = readFileSync(new URL("../public/widget-demo.html", import.meta.url), "utf8");
    const locked = [...html.matchAll(/data-amount="([^"]+)" data-route="([^"]+)" data-lock/g)];
    expect(locked.length).toBeGreaterThan(0);
    for (const [, amount, routeId] of locked) {
      const route = ROUTES.find((r) => r.id === routeId);
      expect(route, routeId).toBeDefined();
      expect(amountError(amount, route!.currency), `${amount} on ${routeId}`).toBeNull();
    }
  });
});
