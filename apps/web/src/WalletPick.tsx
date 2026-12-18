// Shows which wallet a send will use before it starts, lets people pick when several are installed,
// and says plainly when none is.
import { useEffect, useState } from "react";
import { chosen, discoverEvm, remember, remembered, solanaUsable, standardWallets } from "./wallets/pick";

type Found = { id: string; name: string };
const MISSING: Record<string, string> = {
  base: "No Ethereum wallet found in this browser. Add MetaMask, Rabby or Coinbase Wallet, then reload.",
  ethereum: "No Ethereum wallet found in this browser. Add MetaMask, Rabby or Coinbase Wallet, then reload.",
  solana: "No Solana wallet found in this browser. Add Phantom and turn on its testnet mode, then reload.",
  stellar: "Freighter isn't installed in this browser. Add it, then reload.",
};
const SET_UP: Record<string, string> = {
  base: "switch it to Base Sepolia when asked",
  ethereum: "switch it to Sepolia when asked",
  solana: "turn on its testnet mode",
  stellar: "set it to Testnet",
};

async function find(chainId: string): Promise<Found[]> {
  if (chainId === "stellar") {
    const { isConnected } = await import("@stellar/freighter-api");
    return (await isConnected()).isConnected ? [{ id: "freighter", name: "Freighter" }] : [];
  }
  if (chainId === "solana")
    return standardWallets()
      .filter(solanaUsable)
      .map((w) => ({ id: w.name, name: w.name }));
  return (await discoverEvm()).map(({ id, name }) => ({ id, name }));
}

export function WalletPick({ chainId }: { chainId: string }) {
  const kind = chainId === "solana" ? "solana" : chainId === "stellar" ? undefined : "evm";
  const [found, setFound] = useState<Found[] | null>(null);
  const [pick, setPick] = useState<string | undefined>();

  useEffect(() => {
    let live = true;
    setFound(null);
    find(chainId)
      .catch(() => [])
      .then((list) => {
        if (!live) return;
        setFound(list);
        setPick(kind ? chosen(list, (w) => w.id, remembered(kind))?.id : list[0]?.id);
      });
    return () => {
      live = false;
    };
  }, [chainId, kind]);

  if (!found) return null;
  if (!found.length) return <p className="wallet-note missing">{MISSING[chainId]}</p>;
  const current = found.find((w) => w.id === pick) ?? found[0];
  if (found.length === 1 || !kind)
    return (
      <p className="wallet-note">
        Uses {current.name}. Before you send, {SET_UP[chainId]}.
      </p>
    );
  return (
    <div className="wallet-pick">
      <span>Wallet</span>
      <div className="chips">
        {found.map((w) => (
          <button
            key={w.id}
            type="button"
            className={`chip ${w.id === current.id ? "on" : ""}`}
            aria-pressed={w.id === current.id}
            onClick={() => {
              setPick(w.id);
              remember(kind, w.id);
            }}
          >
            {w.name}
          </button>
        ))}
      </div>
    </div>
  );
}
