import { describe, expect, it } from "vitest";
import { BANK_LEFT, BUNNY_SPAN, FEET, HOP, PHONE_RIGHT, TRAIL } from "../src/illoGeometry";

const points = (path: string) =>
  [...path.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const xs = (path: string) => points(path).map(([x]) => x);

describe("intro picture", () => {
  it("keeps the hopping bunny clear of the phone and the bank along its whole path", () => {
    // A cubic curve stays inside the box of its four points, so the outermost x values bound the bunny.
    const x = xs(HOP);
    expect(x).toHaveLength(4);
    expect(Math.min(...x) + BUNNY_SPAN.left).toBeGreaterThan(PHONE_RIGHT);
    expect(Math.max(...x) + BUNNY_SPAN.right).toBeLessThan(BANK_LEFT);
  });

  it("keeps the bunny's feet on the dashed line", () => {
    const line = points(TRAIL);
    expect(points(HOP)).toEqual(line.map(([x, y]) => [x, y - FEET]));
  });
});
