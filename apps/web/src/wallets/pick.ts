// Finds the browser wallets for each chain and remembers the one picked. Loads no chain libraries.
import type { EIP1193Provider } from "viem";

export const SOLANA_CHAIN = "solana:devnet";

export interface StandardAccount {
  address: string;
  publicKey: Uint8Array;
  chains: readonly string[];
}
export interface StandardWallet {
  name: string;
  icon?: string;
  chains: readonly string[];
  features: {
    "standard:connect"?: { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly StandardAccount[] }> };
    "standard:disconnect"?: { disconnect(): Promise<void> };
    "solana:signTransaction"?: {
      signTransaction(
        ...inputs: { account: StandardAccount; transaction: Uint8Array; chain?: string }[]
      ): Promise<readonly { signedTransaction: Uint8Array }[]>;
    };
  };
}

/** Wallets that announce themselves through the Wallet Standard events, each object once. */
export function standardWallets(target: EventTarget = window): StandardWallet[] {
  const found = new Set<StandardWallet>();
  const api = { register: (...ws: StandardWallet[]) => (ws.forEach((w) => found.add(w)), () => undefined) };
  const onRegister = (e: Event) => (e as CustomEvent<(a: typeof api) => void>).detail(api);
  target.addEventListener("wallet-standard:register-wallet", onRegister);
  target.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  target.removeEventListener("wallet-standard:register-wallet", onRegister);
  return [...found];
}

const connecting = new WeakMap<StandardWallet, Promise<{ accounts: readonly StandardAccount[] }>>();

// A second tap while the wallet's prompt is open joins that prompt instead of opening another.
export function connectOnce(wallet: StandardWallet) {
  const open = connecting.get(wallet);
  if (open) return open;
  const ask = wallet.features["standard:connect"]!.connect().finally(() => connecting.delete(wallet));
  connecting.set(wallet, ask);
  return ask;
}

export const solanaUsable = (w: StandardWallet) =>
  w.chains.includes(SOLANA_CHAIN) && !!w.features["standard:connect"] && !!w.features["solana:signTransaction"];

/** The first of each name, since the picker shows and picks wallets by name. */
export const uniqueNames = <T extends { name: string }>(list: T[]) =>
  list.filter((w, i) => list.findIndex((x) => x.name === w.name) === i);

/** Solana wallets that can sign a devnet burn, one per name. */
export const solanaWallets = (target: EventTarget = window) =>
  uniqueNames(standardWallets(target).filter(solanaUsable));

export interface EvmFound {
  id: string;
  name: string;
  icon?: string;
  provider: EIP1193Provider;
}

/** A wallet's own logo, only as an inline image, so it can't load anything or run code. */
export const safeIcon = (s: unknown) =>
  typeof s === "string" && s.length < 100_000 && /^data:image\/(svg\+xml|png|webp|jpeg|gif)[;,]/.test(s)
    ? s
    : undefined;

const label = (s: unknown, fallback: string) => (typeof s === "string" && s.trim() ? s.trim().slice(0, 30) : fallback);

/** EIP-6963 wallets, so MetaMask, Rabby and Coinbase Wallet no longer fight over window.ethereum. */
export async function discoverEvm(target: EventTarget = window, waitMs = 200): Promise<EvmFound[]> {
  const found = new Map<string, EvmFound>();
  const take = (e: Event) => {
    const d = (
      e as CustomEvent<{
        info?: { rdns?: string; uuid?: string; name?: string; icon?: string };
        provider?: EIP1193Provider;
      }>
    ).detail;
    const id = d?.info?.rdns || d?.info?.uuid;
    if (!id || typeof d?.provider?.request !== "function" || found.has(id)) return;
    found.set(id, {
      id,
      name: label(d.info?.name, "Browser wallet"),
      icon: safeIcon(d.info?.icon),
      provider: d.provider,
    });
  };
  target.addEventListener("eip6963:announceProvider", take);
  target.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((ok) => setTimeout(ok, waitMs));
  target.removeEventListener("eip6963:announceProvider", take);
  const injected = (target as { ethereum?: EIP1193Provider }).ethereum;
  if (!found.size && injected) found.set("injected", { id: "injected", name: "Browser wallet", provider: injected });
  return uniqueNames([...found.values()]);
}

type Kind = "evm" | "solana" | "stellar" | "last";
const key = (kind: Kind) => `pinkbunny:wallet:${kind}`;

export function remembered(kind: Kind, storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage) {
  try {
    return storage?.getItem(key(kind)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function remember(
  kind: Kind,
  id: string,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
) {
  try {
    storage?.setItem(key(kind), id.slice(0, 100));
  } catch {
    // Private mode: the pick lasts for this visit only.
  }
}

export function forget(kind: Kind, storage: Pick<Storage, "removeItem"> | undefined = globalThis.localStorage) {
  try {
    storage?.removeItem(key(kind));
  } catch {
    // Nothing stored.
  }
}

/** The remembered wallet when it is still installed, else the first one found. */
export const chosen = <T>(list: T[], id: (t: T) => string, pick: string | undefined) =>
  list.find((t) => id(t) === pick) ?? list[0];

export async function pickedEvm(target: EventTarget = window): Promise<EIP1193Provider | undefined> {
  return chosen(await discoverEvm(target), (w) => w.id, remembered("evm"))?.provider;
}
