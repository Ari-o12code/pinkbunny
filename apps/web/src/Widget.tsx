import { useEffect } from "react";
import { APP_NAME } from "./brand";
import { BunnyMark } from "./BunnyMark";
import { UpdateSlot } from "./UpdateBar";
import { ConnectWallet } from "./ConnectWallet";
import { CashOut, type CashOutEvent } from "./CashOut";
import { CHAINS } from "./chains";
import { MESSAGE_TYPE, readWidgetParams } from "./embedProtocol";
import { ROUTES } from "./routes";

const { preset, parent } = readWidgetParams(
  location.search,
  ROUTES.map((r) => r.id),
  CHAINS.map((c) => c.id),
);
// Events go only to the origin named at load, and carry no amounts, accounts or errors.
const host = window.opener ?? (window.parent !== window ? window.parent : null);
const post = (e: CashOutEvent | { event: "ready" } | { event: "resize"; height: number }) =>
  parent && host?.postMessage({ type: MESSAGE_TYPE, ...e }, parent);

export default function Widget() {
  useEffect(() => {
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
        <CashOut preset={preset} onEvent={post} />
      </section>
    </div>
  );
}
