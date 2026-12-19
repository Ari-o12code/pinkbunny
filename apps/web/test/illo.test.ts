import { describe, expect, it } from "vitest";
import { BANK_LEFT, BUNNY_SPAN, HOP, PHONE_RIGHT } from "../src/illoGeometry";

const xs = (path: string) => [...path.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));

describe("intro picture", () => {
  it("keeps the hopping bunny clear of the phone and the bank along its whole path", () => {
    // A cubic curve stays inside the box of its four points, so the outermost x values bound the bunny.
    const points = xs(HOP);
    expect(points).toHaveLength(4);
    expect(Math.min(...points) + BUNNY_SPAN.left).toBeGreaterThan(PHONE_RIGHT);
    expect(Math.max(...points) + BUNNY_SPAN.right).toBeLessThan(BANK_LEFT);
  });
});
