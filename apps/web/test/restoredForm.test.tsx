import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

describe("form kept across a refresh for a new version", () => {
  it("fills the details back in without a note about the update", async () => {
    const m = new Map<string, string>();
    vi.stubGlobal("location", new URL("https://www.pinkbunny.app/"));
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    });
    vi.resetModules();
    const { saveDraft } = await import("../src/draft");
    saveDraft({ chainId: "base", routeId: "ngn-bank", amount: "0.1", account: "1000000001" });
    const { default: App } = await import("../src/App");
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('value="1000000001"');
    expect(html).not.toContain("was updated");
    vi.unstubAllGlobals();
  });
});
