import { describe, expect, it } from "vitest";
import { shouldReload } from "../src/staleChunk";

describe("shouldReload", () => {
  it("reloads the first time", () => expect(shouldReload(null, 1000)).toBe(true));
  it("does not reload again within a minute", () => expect(shouldReload("1000", 30_000)).toBe(false));
  it("reloads again after a minute", () => expect(shouldReload("1000", 62_000)).toBe(true));
});
