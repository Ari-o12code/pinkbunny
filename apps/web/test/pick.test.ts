import { describe, expect, it, vi } from "vitest";
import {
  SOLANA_CHAIN,
  chosen,
  discoverEvm,
  pickedEvm,
  remember,
  remembered,
  safeIcon,
  solanaWallets,
  type StandardWallet,
} from "../src/wallets/pick";

const provider = (name: string) => ({ name, request: async () => [] });

function browser(wallets: { rdns?: string; name?: string; icon?: string; provider?: unknown }[], injected?: unknown) {
  const t = new EventTarget() as EventTarget & { ethereum?: unknown };
  t.ethereum = injected;
  t.addEventListener("eip6963:requestProvider", () => {
    for (const w of wallets)
      t.dispatchEvent(
        new CustomEvent("eip6963:announceProvider", {
          detail: { info: { rdns: w.rdns, name: w.name, icon: w.icon, uuid: undefined }, provider: w.provider },
        }),
      );
  });
  return t;
}

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("finding EVM wallets", () => {
  it("lists each announced wallet once and skips broken announcements", async () => {
    const rabby = provider("rabby");
    const t = browser(
      [
        { rdns: "io.rabby", name: "Rabby Wallet", provider: rabby },
        { rdns: "io.metamask", name: "MetaMask", provider: provider("mm") },
        { rdns: "io.rabby", name: "Rabby again", provider: provider("dup") },
        { rdns: "bad.wallet", name: "No provider" },
      ],
      provider("window.ethereum"),
    );
    const found = await discoverEvm(t, 0);
    expect(found.map((w) => w.name)).toEqual(["Rabby Wallet", "MetaMask"]);
    expect(found[0].provider).toBe(rabby);
  });

  it("falls back to window.ethereum for wallets without EIP-6963, and finds nothing when there is none", async () => {
    const injected = provider("old");
    expect((await discoverEvm(browser([], injected), 0)).map((w) => w.provider)).toEqual([injected]);
    expect(await discoverEvm(browser([]), 0)).toEqual([]);
  });

  it("uses the remembered wallet while it is installed, else the first", async () => {
    const list = [{ id: "io.rabby" }, { id: "io.metamask" }];
    expect(chosen(list, (w) => w.id, "io.metamask")).toBe(list[1]);
    expect(chosen(list, (w) => w.id, "gone.wallet")).toBe(list[0]);
    const s = memory();
    remember("evm", "io.metamask", s);
    expect(remembered("evm", s)).toBe("io.metamask");
    expect(remembered("solana", s)).toBeUndefined();
  });

  it("hands the picked wallet's provider to the burn", async () => {
    const mm = provider("mm");
    const t = browser([
      { rdns: "io.rabby", name: "Rabby Wallet", provider: provider("rabby") },
      { rdns: "io.metamask", name: "MetaMask", provider: mm },
    ]);
    vi.stubGlobal("localStorage", memory());
    remember("evm", "io.metamask");
    expect(await pickedEvm(t)).toBe(mm);
    vi.unstubAllGlobals();
  });
});

const standard = (name: string, chains = [SOLANA_CHAIN]): StandardWallet => ({
  name,
  chains,
  features: {
    "standard:connect": { connect: async () => ({ accounts: [] }) },
    "solana:signTransaction": { signTransaction: async () => [] },
  },
});

describe("finding Solana wallets", () => {
  it("lists each wallet once when it registers twice, so only the picked one can be highlighted", () => {
    const t = new EventTarget();
    const eclipseOnly = standard("Backpack", ["eclipse:devnet"]);
    const backpack = standard("Backpack");
    const backpackAgain = standard("Backpack");
    const phantom = standard("Phantom");
    const solflare = standard("Solflare");
    t.addEventListener("wallet-standard:app-ready", (e) => {
      const api = (e as CustomEvent<{ register(...w: StandardWallet[]): void }>).detail;
      api.register(eclipseOnly, backpack, backpack);
      api.register(backpackAgain, phantom, solflare);
    });
    const found = solanaWallets(t);
    expect(found.map((w) => w.name)).toEqual(["Backpack", "Phantom", "Solflare"]);
    expect(found[0]).toBe(backpack);
  });
});

describe("EVM wallets that share a name", () => {
  it("shows the name once", async () => {
    const t = browser([
      { rdns: "io.metamask", name: "MetaMask", provider: provider("a") },
      { rdns: "io.metamask.flask", name: "MetaMask", provider: provider("b") },
      { rdns: "io.rabby", name: "Rabby Wallet", provider: provider("c") },
    ]);
    expect((await discoverEvm(t, 0)).map((w) => w.name)).toEqual(["MetaMask", "Rabby Wallet"]);
  });
});

describe("wallet logos", () => {
  const svg = "data:image/svg+xml;base64,PHN2Zy8+";
  it("keeps only inline images, so a logo cannot load a page or run code", () => {
    expect(safeIcon(svg)).toBe(svg);
    expect(safeIcon("data:image/png;base64,iVBOR")).toBe("data:image/png;base64,iVBOR");
    expect(safeIcon("https://evil.example/logo.png")).toBeUndefined();
    expect(safeIcon("javascript:alert(1)")).toBeUndefined();
    expect(safeIcon("data:text/html;base64,PGgxPg==")).toBeUndefined();
    expect(safeIcon(`data:image/png;base64,${"A".repeat(100_000)}`)).toBeUndefined();
    expect(safeIcon(42)).toBeUndefined();
  });

  it("carries the logo an EVM wallet announces", async () => {
    const t = browser([
      { rdns: "io.rabby", name: "Rabby Wallet", icon: svg, provider: provider("r") },
      { rdns: "io.bad", name: "Bad", icon: "https://evil.example/x.png", provider: provider("b") },
    ]);
    expect((await discoverEvm(t, 0)).map((w) => w.icon)).toEqual([svg, undefined]);
  });
});
