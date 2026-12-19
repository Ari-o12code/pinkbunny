import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserError } from "../src/userError";
import {
  connectWallet,
  disconnectWallet,
  fits,
  chainFor,
  kindOf,
  liveWallets,
  onConnect,
  openPicker,
  restoreWallet,
  setSource,
  shortAddress,
  walletState,
  type Connected,
  type WalletBackend,
  type WalletKind,
} from "../src/wallets/session";

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

function backend(answer: (kind: WalletKind, id: string, silent?: boolean) => Connected | null) {
  const calls: { kind: WalletKind; id: string; silent?: boolean }[] = [];
  const dropped: Connected[] = [];
  const b: WalletBackend = {
    list: async () => [],
    connect: async (kind, id, silent) => (calls.push({ kind, id, silent }), answer(kind, id, silent)),
    disconnect: async (c) => void dropped.push(c),
  };
  return { b, calls, dropped };
}

const phantom: Connected = {
  kind: "solana",
  id: "Phantom",
  name: "Phantom",
  address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
};
const rabby: Connected = {
  kind: "evm",
  id: "io.rabby",
  name: "Rabby Wallet",
  address: "0x1234567890abcdef1234567890abcdef12345678",
};

beforeEach(() => vi.stubGlobal("localStorage", memory()));
afterEach(async () => {
  for (const k of ["solana", "evm", "stellar"] as const) await disconnectWallet(backend(() => null).b, k);
  vi.unstubAllGlobals();
});

/** A new page load: fresh module state, same browser storage. */
async function freshVisit() {
  vi.resetModules();
  return import("../src/wallets/session");
}

describe("the connected wallet", () => {
  it("covers only chains of its own kind, so switching chain asks for a fitting wallet", async () => {
    openPicker();
    await connectWallet("evm", "io.rabby", backend(() => rabby).b);
    setSource("base", backend(() => null).b);
    expect(walletState()).toMatchObject({ connected: rabby, picking: false });
    expect(fits(walletState().connected, "base")).toBe(true);
    expect(fits(walletState().connected, "ethereum")).toBe(true);
    expect(fits(walletState().connected, "solana")).toBe(false);
    expect(fits(walletState().connected, "stellar")).toBe(false);
    expect(fits(null, "solana")).toBe(false);
    expect(kindOf("stellar")).toBe("stellar");
  });

  it("shows a short address", () => {
    expect(shortAddress(rabby.address)).toBe("0x1234…5678");
    expect(shortAddress(phantom.address)).toBe("7xKX…gAsU");
  });

  it("stays disconnected when the wallet shares no account", async () => {
    await expect(connectWallet("solana", "Phantom", backend(() => null).b)).rejects.toBeInstanceOf(UserError);
    expect(walletState().connected).toBeNull();
  });

  it("disconnects, tells the wallet, and does not come back on the next visit", async () => {
    const { b, dropped, calls } = backend(() => phantom);
    await connectWallet("solana", "Phantom", b);
    setSource("solana", b);
    await disconnectWallet(b);
    expect(walletState().connected).toBeNull();
    expect(dropped).toEqual([phantom]);
    await restoreWallet(b);
    expect(walletState().connected).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("restores a wallet approved earlier without opening a prompt", async () => {
    await connectWallet("solana", "Phantom", backend(() => phantom).b);
    const next = await freshVisit();
    const { b, calls } = backend((kind) => (kind === "solana" ? phantom : null));
    await next.restoreWallet(b);
    expect(calls).toEqual([{ kind: "solana", id: "Phantom", silent: true }]);
    expect(next.walletState().connected).toEqual(phantom);

    const again = await freshVisit();
    await again.restoreWallet(backend(() => null).b);
    expect(again.walletState().connected).toBeNull();
  });

  it("keeps one wallet per chain and shows it when the chain changes", async () => {
    await connectWallet("solana", "Phantom", backend(() => phantom).b);
    await connectWallet("evm", "io.rabby", backend(() => rabby).b);
    expect(walletState().wallets).toEqual({ solana: phantom, evm: rabby });
    const next = await freshVisit();
    const { b, calls } = backend((kind) => (kind === "solana" ? phantom : kind === "evm" ? rabby : null));
    const seen: string[] = [];
    next.onConnect((c) => seen.push(c.kind));
    await next.restoreWallet(b);
    expect(calls.map((c) => c.kind).sort()).toEqual(["evm", "solana"]);
    expect(calls.every((c) => c.silent)).toBe(true);
    expect(seen).toEqual(["evm"]);
    next.setSource("base", b);
    expect(next.walletState().connected).toEqual(rabby);
    next.setSource("solana", b);
    expect(next.walletState().connected).toEqual(phantom);
    next.setSource("stellar", b);
    expect(next.walletState().connected).toBeNull();
    next.setSource("ethereum", b);
    expect(next.walletState().connected).toEqual(rabby);
    await next.disconnectWallet(b);
    expect(next.walletState().connected).toBeNull();
    next.setSource("solana", b);
    expect(next.walletState().connected).toEqual(phantom);
  });

  it("brings back a remembered wallet when its chain is picked later", async () => {
    await connectWallet("stellar", "freighter", backend(() => ({ ...phantom, kind: "stellar", id: "freighter" })).b);
    const next = await freshVisit();
    let ready = false;
    const { b } = backend((kind) => (kind === "stellar" && ready ? { ...phantom, kind, id: "freighter" } : null));
    await next.restoreWallet(b);
    ready = true;
    next.setSource("stellar", b);
    await vi.waitFor(() => expect(next.walletState().connected?.kind).toBe("stellar"));
  });

  it("tells the form which wallet connected, so it can pick that wallet's chain", async () => {
    const seen: string[] = [];
    const stop = onConnect((c) => seen.push(chainFor(c.kind)));
    await connectWallet("solana", "Phantom", backend(() => phantom).b);
    await connectWallet("evm", "io.rabby", backend(() => rabby).b);
    stop();
    await connectWallet("evm", "io.rabby", backend(() => rabby).b);
    expect(seen).toEqual(["solana", "base"]);
  });

  it("shows a wallet's logo on every chain when it gives one on only one of them", async () => {
    const svg = "data:image/svg+xml;base64,PHN2Zy8+";
    const page = new EventTarget();
    page.addEventListener("wallet-standard:app-ready", (e) =>
      (e as CustomEvent<{ register(w: unknown): void }>).detail.register({
        name: "Phantom",
        icon: svg,
        chains: ["solana:devnet"],
        features: { "standard:connect": { connect: async () => ({ accounts: [] }) }, "solana:signTransaction": {} },
      }),
    );
    page.addEventListener("eip6963:requestProvider", () =>
      page.dispatchEvent(
        new CustomEvent("eip6963:announceProvider", {
          detail: { info: { rdns: "app.phantom", name: "Phantom" }, provider: { request: async () => [] } },
        }),
      ),
    );
    vi.stubGlobal("window", page);
    expect(await liveWallets.list("evm")).toEqual([{ id: "app.phantom", name: "Phantom", icon: svg }]);
  });
});
