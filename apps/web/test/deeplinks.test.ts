import { describe, expect, it } from "vitest";
import { onPhone, walletAppLinks } from "../src/wallets/deeplinks";

const origin = "https://www.pinkbunny.app";

describe("opening PinkBunny in a wallet app", () => {
  it("uses each wallet's documented link and keeps the chosen chain where the link allows", () => {
    expect(walletAppLinks("solana", origin, "solana")).toEqual([
      {
        name: "Phantom",
        href: "https://phantom.com/ul/browse/https%3A%2F%2Fwww.pinkbunny.app%2F%3Ffrom%3Dsolana?ref=https%3A%2F%2Fwww.pinkbunny.app",
      },
      {
        name: "Backpack",
        href: "https://backpack.app/ul/v1/browse/https%3A%2F%2Fwww.pinkbunny.app%2F%3Ffrom%3Dsolana?ref=https%3A%2F%2Fwww.pinkbunny.app",
      },
    ]);
    const evm = walletAppLinks("evm", origin, "ethereum");
    expect(evm.map((l) => l.name)).toEqual(["MetaMask", "Phantom"]);
    expect(evm[0].href).toBe("https://link.metamask.io/dapp/www.pinkbunny.app");
    expect(evm[1].href).toContain(encodeURIComponent("/?from=ethereum"));
    expect(walletAppLinks("stellar", origin, "stellar")).toEqual([]);
  });

  it("only treats phones and tablets as phones", () => {
    expect(onPhone("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) WhatsApp")).toBe(true);
    expect(onPhone("Mozilla/5.0 (Linux; Android 15)")).toBe(true);
    expect(onPhone("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe(false);
  });
});
