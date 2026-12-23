import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

describe("new-version notice", () => {
  it("has a place in the top bar between the name and the testnet tag", async () => {
    vi.stubGlobal("location", new URL("https://www.pinkbunny.app/"));
    const { default: App } = await import("../src/App");
    const top = renderToStaticMarkup(<App />).match(/<header class="top">[\s\S]*?<\/header>/)![0];
    expect(top).toMatch(/PinkBunny<\/strong><div id="update-slot" class="update-slot"><\/div><span class="tag">/);
    vi.unstubAllGlobals();
  });
});
