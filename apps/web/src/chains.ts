// "bridge" sources move USDC to Stellar through Circle's CCTP; "native" sources are already on Stellar.
export type SourceChain = { id: string; label: string; wallet: string; kind: "bridge" | "native" };

export const CHAINS: SourceChain[] = [
  { id: "solana", label: "Solana", wallet: "Phantom", kind: "bridge" },
  { id: "base", label: "Base", wallet: "your wallet", kind: "bridge" },
  { id: "ethereum", label: "Ethereum", wallet: "your wallet", kind: "bridge" },
  { id: "stellar", label: "Stellar", wallet: "Freighter", kind: "native" },
];

const EXPLORER: Record<string, (hash: string) => string> = {
  solana: (h) => `https://explorer.solana.com/tx/${h}?cluster=devnet`,
  base: (h) => `https://sepolia.basescan.org/tx/${h}`,
  ethereum: (h) => `https://sepolia.etherscan.io/tx/${h}`,
  stellar: (h) => `https://stellar.expert/explorer/testnet/tx/${h}`,
};

/** Testnet explorer page for a transaction, or undefined for an unknown chain or a malformed hash. */
export function explorerUrl(chain: string, hash: string) {
  return /^[0-9A-Za-z]{32,128}$/.test(hash.replace(/^0x/, "")) ? EXPLORER[chain]?.(hash) : undefined;
}
