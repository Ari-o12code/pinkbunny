// Phone browsers have no wallet extensions, so offer to open the site inside a wallet app's own browser.
// Formats come from each wallet's docs: docs.phantom.com, docs.backpack.app and docs.metamask.io.
import type { WalletKind } from "./session";

export interface AppLink {
  name: string;
  href: string;
}

const enc = encodeURIComponent;

export function walletAppLinks(kind: WalletKind, origin: string, chainId: string): AppLink[] {
  const page = `${origin}/?from=${enc(chainId)}`;
  const phantom = { name: "Phantom", href: `https://phantom.com/ul/browse/${enc(page)}?ref=${enc(origin)}` };
  const backpack = { name: "Backpack", href: `https://backpack.app/ul/v1/browse/${enc(page)}?ref=${enc(origin)}` };
  // MetaMask's docs show the bare host, so the page starts on the default chain and the wallet picks Base.
  const metamask = { name: "MetaMask", href: `https://link.metamask.io/dapp/${origin.replace(/^https?:\/\//, "")}` };
  if (kind === "solana") return [phantom, backpack];
  if (kind === "evm") return [metamask, phantom];
  return [];
}

/** A phone or tablet, where browsers cannot load wallet extensions. */
export const onPhone = (ua = globalThis.navigator?.userAgent ?? "") => /iPhone|iPad|iPod|Android/i.test(ua);
