import { describe, expect, it } from "vitest";
import { ROUTES } from "../src/routes";
import { ANCHOR_DOMAIN } from "../src/services/config";

describe("routes", () => {
  it("pays every SEP-24 route through our own anchor", () => {
    for (const r of ROUTES.filter((r) => !r.p2p)) expect(r.anchor, r.id).toBe(ANCHOR_DOMAIN);
  });

  it("pays US dollars 1:1 as a simulated payout", () => {
    const usd = ROUTES.find((r) => r.currency === "USD")!;
    expect(usd).toMatchObject({ testRate: 1, simulated: true });
  });
});
