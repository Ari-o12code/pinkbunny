import { expect, it } from "vitest";
import { RateLimiter } from "../src/index.js";

it("allows max hits per window, per key", () => {
  let t = 0;
  const r = new RateLimiter(2, 1000, () => t);
  expect([r.allow("a"), r.allow("a"), r.allow("a"), r.allow("b")]).toEqual([true, true, false, true]);
  t = 1000;
  expect(r.allow("a")).toBe(true);
});
