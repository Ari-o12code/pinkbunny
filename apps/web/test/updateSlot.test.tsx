import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

describe("new-version notice", () => {
  it("has a place in the top bar between the name and the testnet tag, and one under the bar", async () => {
    vi.stubGlobal("location", new URL("https://www.pinkbunny.app/"));
    const { default: App } = await import("../src/App");
    const html = renderToStaticMarkup(<App />);
    expect(html).toMatch(/PinkBunny<\/strong><div class="update-slot in-bar"><\/div><span class="tag">/);
    expect(html).toMatch(/<\/header><div class="update-slot under"><\/div>/);
    vi.unstubAllGlobals();
  });
});
