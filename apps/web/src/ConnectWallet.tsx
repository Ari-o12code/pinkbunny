// The top-right wallet pill and the picker, which lists only wallets for the chain chosen to send from.
import { useEffect, useState } from "react";
import { userMessage } from "./errors";
import {
  KIND_LABEL,
  connectWallet,
  disconnectWallet,
  fits,
  kindOf,
  liveWallets,
  openPicker,
  restoreWallet,
  shortAddress,
  useWallet,
  type Choice,
  type WalletKind,
} from "./wallets/session";

const MISSING: Record<string, string> = {
  evm: "No Ethereum wallet in this browser. Add MetaMask, Rabby or Coinbase Wallet, then reload.",
  solana: "No Solana wallet in this browser. Add Phantom and turn on its testnet mode, then reload.",
  stellar: "Varial isn't in this browser. Add it, then reload.",
};
const SET_UP: Record<string, string> = {
  evm: "Your wallet will ask to switch to the testnet when you send.",
  solana: "Turn on your wallet's testnet mode before you send.",
  stellar: "Set Varial to Testnet before you send.",
};

export function ConnectWallet() {
  const { connected } = useWallet();
  useEffect(() => void restoreWallet(), []);
  return (
    <>
      <button type="button" className="pill" onClick={() => openPicker()}>
        {connected ? (
          <>
            <WalletIcon w={connected} />
            <b>{connected.name}</b> {shortAddress(connected.address)}
          </>
        ) : (
          "Connect wallet"
        )}
      </button>
      <WalletSheet />
    </>
  );
}

/** The wallet's own logo, or its first letter when it gives none. */
function WalletIcon({ w }: { w: Choice }) {
  return w.icon ? (
    <img className="wicon" src={w.icon} alt="" width={20} height={20} />
  ) : (
    <span className="wicon letter" aria-hidden>
      {w.name.slice(0, 1)}
    </span>
  );
}

function WalletSheet() {
  return useWallet().picking ? <SheetBody /> : null;
}

// Mounted fresh on every open, so no list or error carries over.
const KINDS: WalletKind[] = ["solana", "evm", "stellar"];

function SheetBody() {
  const { source, connected } = useWallet();
  const kind = kindOf(source);
  const [lists, setLists] = useState<Partial<Record<WalletKind, Choice[]>> | null>(null);
  const [switching, setSwitching] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const showList = !fits(connected, source) || switching;

  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && openPicker(false);
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, []);

  useEffect(() => {
    if (!showList) return;
    let live = true;
    Promise.all(KINDS.map((k) => liveWallets.list(k).catch(() => []))).then(
      (found) => live && setLists(Object.fromEntries(KINDS.map((k, i) => [k, found[i]]))),
    );
    return () => {
      live = false;
    };
  }, [showList]);

  const pick = async (k: WalletKind, w: Choice) => {
    setBusy(`${k}:${w.id}`);
    setError("");
    try {
      await connectWallet(k, w.id);
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy(undefined);
    }
  };
  // The chain chosen to send from comes first; picking another kind's wallet switches the chain.
  const order = [kind, ...KINDS.filter((k) => k !== kind)];
  const groups = lists ? order.filter((k) => lists[k]?.length) : [];

  return (
    <div className="sheet-back" onClick={(e) => e.target === e.currentTarget && openPicker(false)}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Wallet">
        {!showList && connected ? (
          <>
            <h2 className="wtitle">
              <WalletIcon w={connected} />
              {connected.name}
            </h2>
            <p className="addr">{shortAddress(connected.address)}</p>
            <button type="button" onClick={() => setSwitching(true)}>
              Switch wallet
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => void disconnectWallet().then(() => openPicker(false))}
            >
              Disconnect
            </button>
          </>
        ) : (
          <>
            <h2>Connect a wallet</h2>
            {lists === null ? (
              <p>Looking for wallets…</p>
            ) : groups.length === 0 ? (
              <p className="err">{MISSING[kind]}</p>
            ) : (
              <>
                {groups.map((k) => (
                  <div key={k} className="wgroup">
                    <h3>{KIND_LABEL[k]}</h3>
                    <ul className="wallets">
                      {lists[k]!.map((w) => (
                        <li key={w.id}>
                          <button type="button" disabled={!!busy} onClick={() => void pick(k, w)}>
                            <WalletIcon w={w} />
                            {busy === `${k}:${w.id}` ? `Approve in ${w.name}…` : w.name}
                            {connected?.kind === k && connected.id === w.id && <span> · connected</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                <small>{SET_UP[kind]}</small>
              </>
            )}
            {error && <p className="err">{error}</p>}
          </>
        )}
        <button type="button" className="ghost" onClick={() => openPicker(false)}>
          Close
        </button>
      </div>
    </div>
  );
}

/** The wallet that will send, shown in a form once one that fits the chain is connected. */
export function WalletLine({ chainId }: { chainId: string }) {
  const { connected } = useWallet();
  if (!fits(connected, chainId)) return null;
  return (
    <p className="wallet-note">
      From {connected!.name}, {shortAddress(connected!.address)}
    </p>
  );
}
