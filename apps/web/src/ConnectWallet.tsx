// The top-right wallet pill and the picker, which lists only wallets for the chain chosen to send from.
import { useEffect, useState } from "react";
import { userMessage } from "./errors";
import { onPhone, walletAppLinks } from "./wallets/deeplinks";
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

const NONE = "No wallet in this browser yet. Add Phantom, MetaMask or Varial, then reload.";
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
  const [lists, setLists] = useState<Partial<Record<WalletKind, Choice[]>>>({});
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
    // Each chain's wallets show as soon as they're found; Varial can take a few seconds to answer.
    for (const k of KINDS)
      liveWallets
        .list(k)
        .catch(() => [])
        .then((l) => live && setLists((had) => ({ ...had, [k]: l })));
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
  const groups = order.filter((k) => lists[k]?.length);
  const searching = KINDS.some((k) => !lists[k]);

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
            {groups.length === 0 ? (
              searching ? (
                <p>Looking for wallets…</p>
              ) : onPhone() ? (
                <PhoneWallets kind={kind} chainId={source} />
              ) : (
                <p className="err">{NONE}</p>
              )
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
                {searching && <p>Looking for more wallets…</p>}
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

/** On a phone, open PinkBunny inside a wallet app, which has the wallet built in. */
function PhoneWallets({ kind, chainId }: { kind: WalletKind; chainId: string }) {
  const links = walletAppLinks(kind, location.origin, chainId);
  if (!links.length) return <p className="err">For Stellar, open PinkBunny on a computer with the Varial extension.</p>;
  return (
    <>
      <p>Open PinkBunny in your wallet app to connect.</p>
      <ul className="wallets">
        {links.map((l) => (
          <li key={l.name}>
            <a className="wallet-app" href={l.href} rel="noopener noreferrer">
              Open in {l.name}
            </a>
          </li>
        ))}
      </ul>
    </>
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
