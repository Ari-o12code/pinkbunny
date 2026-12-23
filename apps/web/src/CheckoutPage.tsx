import { useEffect } from "react";
import { APP_NAME } from "./brand";
import { BunnyMark } from "./BunnyMark";
import { UpdateSlot } from "./UpdateBar";
import { ConnectWallet } from "./ConnectWallet";
import { Checkout, type CheckoutEvent } from "./Checkout";
import { CHAINS } from "./chains";
import { MESSAGE_TYPE, readCheckoutParams } from "./embedProtocol";

const { order, parent } = readCheckoutParams(
  location.search,
  CHAINS.map((c) => c.id),
);
// Events go only to the origin named at load. The host should still verify a payment on Stellar.
const host = window.opener ?? (window.parent !== window ? window.parent : null);
const post = (e: CheckoutEvent | { event: "ready" } | { event: "resize"; height: number }) =>
  parent && host?.postMessage({ type: MESSAGE_TYPE, ...e }, parent);

export default function CheckoutPage() {
  useEffect(() => {
    if (!host) document.body.classList.add("standalone");
    post({ event: "ready" });
    const ro = new ResizeObserver(() => post({ event: "resize", height: document.body.scrollHeight }));
    ro.observe(document.body);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="widget">
      <header className="top">
        <BunnyMark />
        <strong>{APP_NAME}</strong>
        <UpdateSlot />
        <span className="tag">Testnet</span>
        <ConnectWallet />
      </header>
      <UpdateSlot under />
      <section className="card" aria-live="polite">
        <Checkout order={order} onEvent={post} />
      </section>
      <p className="fine">
        We cover Stellar fees on payments from Solana, Base and Ethereum. You approve the payment in your wallet.
      </p>
    </div>
  );
}
