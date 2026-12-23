// The wallet connected from the top bar, shared by the header, the send form and the checkout.
import { useSyncExternalStore } from "react";
import type { EIP1193Provider } from "viem";
import { UserError } from "../userError";
import { SOLANA_CHAIN, connectOnce, discoverEvm, forget, remember, remembered, safeIcon, solanaWallets } from "./pick";
import { fresh } from "../staleChunk";

export type WalletKind = "evm" | "solana" | "stellar";
export interface Choice {
  id: string;
  name: string;
  icon?: string;
}
export interface Connected extends Choice {
  kind: WalletKind;
  address: string;
}
export interface WalletBackend {
  list(kind: WalletKind): Promise<Choice[]>;
  /** Silent connects only reuse an approval the wallet already gave, and never open a prompt. */
  connect(kind: WalletKind, id: string, silent?: boolean): Promise<Connected | null>;
  disconnect(c: Connected): Promise<void>;
}

export const kindOf = (chainId: string): WalletKind =>
  chainId === "solana" ? "solana" : chainId === "stellar" ? "stellar" : "evm";
export const KIND_LABEL: Record<WalletKind, string> = { evm: "Base or Ethereum", solana: "Solana", stellar: "Stellar" };
/** The chain to send from when a wallet of this kind connects. */
export const chainFor = (kind: WalletKind) => (kind === "evm" ? "base" : kind);
export const fits = (c: Connected | null, chainId: string) => !!c && c.kind === kindOf(chainId);
export const shortAddress = (a: string) => {
  const head = a.startsWith("0x") ? 6 : 4;
  return a.length > head + 6 ? `${a.slice(0, head)}…${a.slice(-4)}` : a;
};

interface State {
  source: string;
  /** The wallet for the chosen chain, if one is connected. */
  connected: Connected | null;
  /** Every wallet connected this visit, one per kind. */
  wallets: Partial<Record<WalletKind, Connected>>;
  picking: boolean;
}
let state: State = { source: "solana", connected: null, wallets: {}, picking: false };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  const merged = { ...state, ...next };
  state = { ...merged, connected: merged.wallets[kindOf(merged.source)] ?? null };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const walletState = () => state;
export const useWallet = () => useSyncExternalStore(subscribe, walletState, walletState);
/** True when the chain chosen to send from still needs a wallet connected. */
export const useNeedsWallet = (chainId: string) => !fits(useWallet().connected, chainId);
/** Switches chain and shows that chain's wallet, bringing back one approved on an earlier visit. */
export const setSource = (chainId: string, b: WalletBackend = liveWallets) => {
  if (state.source === chainId) return;
  set({ source: chainId });
  void quietly(kindOf(chainId), b);
};
const joiners = new Set<(c: Connected) => void>();
/** Called with each wallet that connects or comes back from an earlier visit. */
export const onConnect = (f: (c: Connected) => void) => (joiners.add(f), () => void joiners.delete(f));
export const openPicker = (open = true) => set({ picking: open });

// Some wallets give a logo only on one chain, so borrow it from the same wallet's other listing.
const sameName = (name: string) => safeIcon(solanaWallets().find((w) => w.name === name)?.icon);

const evmFound = async (id: string) => {
  const found = (await discoverEvm()).find((w) => w.id === id);
  if (!found) throw new UserError("That wallet isn't in this browser anymore. Pick another.");
  return found;
};
const evmProvider = async (id: string): Promise<EIP1193Provider> => (await evmFound(id)).provider;

export const liveWallets: WalletBackend = {
  async list(kind) {
    if (kind === "solana") return solanaWallets().map((w) => ({ id: w.name, name: w.name, icon: safeIcon(w.icon) }));
    if (kind === "evm")
      return (await discoverEvm()).map(({ id, name, icon }) => ({ id, name, icon: icon ?? sameName(name) }));
    const { isConnected } = await fresh(() => import("@stellar/varial-sdk"));
    // The id stays "freighter" so a pick saved before the rename still restores.
    return (await isConnected()).isConnected ? [{ id: "freighter", name: "Varial" }] : [];
  },
  async connect(kind, id, silent) {
    if (kind === "solana") {
      const wallet = solanaWallets().find((w) => w.name === id);
      if (!wallet) throw new UserError("That wallet isn't in this browser anymore. Pick another.");
      const { accounts } = silent
        ? await wallet.features["standard:connect"]!.connect({ silent: true })
        : await connectOnce(wallet);
      const account = accounts.find((a) => a.chains.includes(SOLANA_CHAIN)) ?? accounts[0];
      if (!account) return silent ? null : Promise.reject(new UserError(`${id} didn't share an account`));
      return { kind, id, name: wallet.name, icon: safeIcon(wallet.icon), address: account.address };
    }
    if (kind === "evm") {
      const { provider, name, icon: own } = await evmFound(id);
      const icon = own ?? sameName(name);
      const address = silent
        ? ((await provider.request({ method: "eth_accounts" })) as string[])[0]
        : await (await fresh(() => import("./evm"))).account(provider);
      if (!address) return silent ? null : Promise.reject(new UserError("The wallet didn't share an account"));
      return { kind, id, name, icon, address };
    }
    if (silent) {
      const f = await fresh(() => import("@stellar/varial-sdk"));
      if (!(await f.isAllowed()).isAllowed) return null;
      const { address } = await f.getAddress();
      return address ? { kind, id, name: "Varial", address } : null;
    }
    const signer = await (await fresh(() => import("./varial"))).connectVarial();
    return { kind, id, name: "Varial", address: signer.publicKey() };
  },
  async disconnect(c) {
    if (c.kind === "solana")
      await solanaWallets()
        .find((w) => w.name === c.id)
        ?.features["standard:disconnect"]?.disconnect()
        .catch(() => undefined);
    if (c.kind === "stellar")
      await (await fresh(() => import("@stellar/varial-sdk"))).disconnect().catch(() => undefined);
    if (c.kind === "evm")
      await evmProvider(c.id)
        .then((p) => p.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] } as never))
        .catch(() => undefined);
  },
};

export async function connectWallet(kind: WalletKind, id: string, b: WalletBackend = liveWallets) {
  const c = await b.connect(kind, id);
  if (!c) throw new UserError("The wallet didn't connect. Try again and approve in your wallet.");
  remember(kind, id);
  remember("last", kind);
  set({ wallets: { ...state.wallets, [kind]: c }, picking: false });
  joiners.forEach((f) => f(c));
  return c;
}

/** Disconnects the wallet for the chosen chain, or for the kind given, and stops bringing it back. */
export async function disconnectWallet(b: WalletBackend = liveWallets, kind = kindOf(state.source)) {
  const c = state.wallets[kind];
  const wallets = { ...state.wallets };
  delete wallets[kind];
  set({ wallets });
  forget(kind);
  if (remembered("last") === kind) forget("last");
  if (c) await b.disconnect(c);
}

const KINDS: WalletKind[] = ["solana", "evm", "stellar"];

/** Asks a remembered wallet for its account without a prompt. */
async function quietly(kind: WalletKind, b: WalletBackend) {
  const id = remembered(kind);
  if (!id || state.wallets[kind]) return null;
  const c = await b.connect(kind, id, true).catch(() => null);
  if (!c || state.wallets[kind] || remembered(kind) !== id) return null;
  set({ wallets: { ...state.wallets, [kind]: c } });
  return c;
}

/** Shows every wallet approved on an earlier visit without asking again, starting on the last one used. */
export async function restoreWallet(b: WalletBackend = liveWallets) {
  const last = remembered("last") as WalletKind | undefined;
  const back = await Promise.all(KINDS.map((k) => quietly(k, b)));
  const lead = back.find((c) => c?.kind === last);
  if (lead) joiners.forEach((f) => f(lead));
}
