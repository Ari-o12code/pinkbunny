import { describe, expect, it } from "vitest";
import { PAYOUT_DETAIL, ROUTES } from "../src/routes";
import { ANCHOR_DOMAIN } from "../src/services/config";

describe("routes", () => {
  it("pays every SEP-24 route through our own anchor", () => {
    for (const r of ROUTES.filter((r) => !r.p2p)) expect(r.anchor, r.id).toBe(ANCHOR_DOMAIN);
  });

  it("pays US dollars 1:1 as a simulated payout", () => {
    const usd = ROUTES.find((r) => r.currency === "USD")!;
    expect(usd).toMatchObject({ testRate: 1, simulated: true });
  });

  it("names every route in plain words and keeps the technical detail in the info note", () => {
    for (const r of ROUTES) expect(`${r.label} ${r.via}`, r.id).not.toMatch(/SEP|anchor|P2P|escrow|liquidity|FAST/i);
    expect(ROUTES.find((r) => r.currency === "GHS")!.via).toMatch(/mobile money/);
    expect(PAYOUT_DETAIL).toMatch(/SEP-24/);
    expect(PAYOUT_DETAIL).toMatch(/simulated/);
  });
});
