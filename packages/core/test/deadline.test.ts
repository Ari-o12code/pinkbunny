import { afterEach, describe, expect, it, vi } from "vitest";
import { DeadlineError, deadline, withDeadlines } from "../src/deadline.js";

const never = () => new Promise<never>(() => undefined);

describe("deadline", () => {
  afterEach(() => vi.restoreAllMocks());

  it("gives up on work that never finishes and names it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(deadline(never(), 20, "horizon.loadAccount")).rejects.toBeInstanceOf(DeadlineError);
    expect(log).toHaveBeenCalledWith("timed out: horizon.loadAccount after 20ms");
  });

  it("passes through work that finishes in time", async () => {
    await expect(deadline(Promise.resolve(7), 1000, "x")).resolves.toBe(7);
  });

  it("calls onLate only when the work runs out of time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onLate = vi.fn();
    await deadline(Promise.resolve(1), 1000, "fast", onLate);
    expect(onLate).not.toHaveBeenCalled();
    await expect(withDeadlines({ stall: never }, 20, "db", {}, onLate).stall()).rejects.toBeInstanceOf(DeadlineError);
    expect(onLate).toHaveBeenCalledTimes(1);
  });
});

describe("withDeadlines", () => {
  afterEach(() => vi.restoreAllMocks());

  class Store {
    #hits = 0;
    async hit() {
      return ++this.#hits;
    }
    stall() {
      return never();
    }
    slowSubmit() {
      return new Promise<string>((ok) => setTimeout(() => ok("hash"), 60));
    }
    plain() {
      return "sync";
    }
  }

  it("limits every async method and keeps private state working", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = withDeadlines(new Store(), 20, "db", { slowSubmit: 500 });
    await expect(s.hit()).resolves.toBe(1);
    await expect(s.hit()).resolves.toBe(2);
    expect(s.plain()).toBe("sync");
    await expect(s.stall()).rejects.toThrow("db.stall timed out");
    await expect(s.slowSubmit()).resolves.toBe("hash");
  });

  it("limits the methods of a spread copy too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const deps = { ...withDeadlines({ submit: never, id: "G" }, 20, "relayer") };
    expect(deps.id).toBe("G");
    await expect(deps.submit()).rejects.toThrow("relayer.submit timed out");
  });
});
