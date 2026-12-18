import { describe, expect, it, vi } from "vitest";
import { chosen, discoverEvm, pickedEvm, remember, remembered } from "../src/wallets/pick";

const provider = (name: string) => ({ name, request: async () => [] });

function browser(wallets: { rdns?: string; name?: string; provider?: unknown }[], injected?: unknown) {
  const t = new EventTarget() as EventTarget & { ethereum?: unknown };
  t.ethereum = injected;
  t.addEventListener("eip6963:requestProvider", () => {
    for (const w of wallets)
      t.dispatchEvent(
        new CustomEvent("eip6963:announceProvider", {
          detail: { info: { rdns: w.rdns, name: w.name, uuid: undefined }, provider: w.provider },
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
