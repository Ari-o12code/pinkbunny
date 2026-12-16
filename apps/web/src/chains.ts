export type SourceChain = { id: string; label: string; wallet: string };
export const CHAINS: SourceChain[] = [
  { id: "solana", label: "Solana", wallet: "Phantom" },
  { id: "base", label: "Base", wallet: "your wallet" },
  { id: "ethereum", label: "Ethereum", wallet: "your wallet" },
];
