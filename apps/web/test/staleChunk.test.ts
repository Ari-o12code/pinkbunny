import { describe, expect, it, vi } from "vitest";
import { beforeReload, fresh, reloadOnStaleChunk, shouldReload } from "../src/staleChunk";
import { saveDraft, takeDraft } from "../src/draft";
import { newerBuild } from "../src/newVersion";
import { preloadPayPaths } from "../src/preload";

describe("shouldReload", () => {
  it("reloads the first time", () => expect(shouldReload(null, 1000)).toBe(true));
  it("does not reload again within a minute", () => expect(shouldReload("1000", 30_000)).toBe(false));
  it("reloads again after a minute", () => expect(shouldReload("1000", 62_000)).toBe(true));
});

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

// A window with Vite's preload helper as Vite 8 builds it: a prevented vite:preloadError resolves the import to undefined.
function staleTab() {
  const listeners: ((e: Event) => void)[] = [];
  const reload = vi.fn();
  const win = {
    sessionStorage: memory(),
    location: { reload },
    addEventListener: (_: string, f: (e: Event) => void) => listeners.push(f),
  } as unknown as Window;
  const viteImport = <T>(): Promise<T> => {
    const e = new Event("vite:preloadError", { cancelable: true });
    for (const f of listeners) f(e);
    if (!e.defaultPrevented) return Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
    return Promise.resolve(undefined as T);
  };
  return { win, reload, viteImport };
}

describe("a tab left open across a deploy", () => {
  it("used to throw before the reload landed", async () => {
    const { win, viteImport } = staleTab();
    reloadOnStaleChunk(win);
    const run = async () => {
      const { liveDeps } = (await viteImport<{ liveDeps: () => void }>())!;
      return liveDeps;
    };
    await expect(run()).rejects.toThrow(/Cannot destructure property 'liveDeps'/);
  });

  it("now waits for the reload, keeps the form and shows no error", async () => {
    const { win, reload, viteImport } = staleTab();
    const store = memory();
    const undo = beforeReload(() => saveDraft({ chainId: "solana", amount: "1", account: "1000000001" }, store));
    reloadOnStaleChunk(win);
    const outcome = await Promise.race([
      fresh(() => viteImport<{ liveDeps: () => void }>()).then(
        () => "loaded",
        () => "failed",
      ),
      new Promise((f) => setTimeout(() => f("waiting"), 50)),
    ]);
    undo();
    expect(outcome).toBe("waiting");
    expect(reload).toHaveBeenCalledOnce();
    expect(takeDraft(store)).toMatchObject({ chainId: "solana", amount: "1", account: "1000000001" });
  });

  it("passes a loaded module straight through", async () => {
    await expect(fresh(async () => ({ ok: 1 }))).resolves.toEqual({ ok: 1 });
  });
});

describe("draft", () => {
  it("is read once", () => {
    const s = memory();
    saveDraft({ routeId: "try-bank" }, s, 1000);
    expect(takeDraft(s, 2000)).toEqual({ routeId: "try-bank" });
    expect(takeDraft(s, 2000)).toBeUndefined();
  });
  it("expires after ten minutes and drops odd values", () => {
    const s = memory();
    saveDraft({ routeId: "try-bank" }, s, 0);
    expect(takeDraft(s, 11 * 60_000)).toBeUndefined();
    s.setItem("pinkbunny:draft", JSON.stringify({ at: 0, account: { x: 1 }, chainId: "x".repeat(99) }));
    expect(takeDraft(s, 1)).toEqual({});
  });
});

describe("new version", () => {
  const server = (body: unknown, status = 200) =>
    (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  it("spots a newer build", async () => {
    expect(await newerBuild("2afe798", server({ sha: "0387ffc1234" }))).toBe(true);
  });
  it("stays quiet on the same build, a dev build or a bad answer", async () => {
    expect(await newerBuild("0387ffc", server({ sha: "0387ffc1234" }))).toBe(false);
    expect(await newerBuild("dev", server({ sha: "0387ffc1234" }))).toBe(false);
    expect(await newerBuild("2afe798", server({ sha: "<script>" }))).toBe(false);
    expect(await newerBuild("2afe798", server({}, 404))).toBe(false);
  });
});

describe("idle preload", () => {
  it("loads every pay-path module once the page is idle, and ignores a failed one", async () => {
    const loads: string[] = [];
    let idle: (() => void) | undefined;
    const win = {
      document: { readyState: "complete" },
      requestIdleCallback: (f: () => void) => void (idle = f),
    } as unknown as Window;
    preloadPayPaths(win, [
      async () => void loads.push("a"),
      () => Promise.reject(new Error("gone")),
      async () => void loads.push("b"),
    ]);
    expect(loads).toEqual([]);
    idle!();
    await new Promise((f) => setTimeout(f, 0));
    expect(loads).toEqual(["a", "b"]);
  });
});
