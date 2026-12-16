// embed.js: puts PinkBunny cash-out or checkout on any page, inline or in a popup.
import {
  checkoutUrl,
  isWidgetEvent,
  widgetUrl,
  type CheckoutOptions,
  type WidgetEvent,
  type WidgetOptions,
} from "./embedProtocol";

type OnEvent = (e: WidgetEvent) => void;
export type EmbedOptions = WidgetOptions & { onEvent?: OnEvent };
export type EmbedCheckoutOptions = CheckoutOptions & { onEvent?: OnEvent };

const script = document.currentScript as HTMLScriptElement | null;
const base = new URL(script?.src ?? location.href).origin;

function listen(source: () => Window | null, frame: HTMLIFrameElement | null, onEvent?: OnEvent) {
  const h = (e: MessageEvent) => {
    if (e.origin !== base || e.source !== source() || !isWidgetEvent(e.data)) return;
    if (e.data.event === "resize" && frame) frame.style.height = `${Math.min(e.data.height + 4, 1200)}px`;
    onEvent?.(e.data);
  };
  window.addEventListener("message", h);
  return () => window.removeEventListener("message", h);
}

function inline(target: string | Element, src: string, title: string, onEvent?: OnEvent) {
  const el = typeof target === "string" ? document.querySelector(target) : target;
  if (!el) throw new Error("PinkBunny: nothing to mount in");
  const frame = document.createElement("iframe");
  frame.src = src;
  frame.title = title;
  Object.assign(frame.style, { width: "100%", maxWidth: "460px", height: "680px", border: "0", display: "block" });
  el.replaceChildren(frame);
  const stop = listen(() => frame.contentWindow, frame, onEvent);
  return {
    destroy() {
      stop();
      frame.remove();
    },
  };
}

function popup(src: string, onEvent?: OnEvent) {
  const w = window.open(src, "pinkbunny", "popup,width=480,height=780");
  if (!w) throw new Error("PinkBunny: the popup was blocked");
  const stop = listen(() => w, null, onEvent);
  return {
    close() {
      stop();
      w.close();
    },
  };
}

export const mount = (target: string | Element, o: EmbedOptions = {}) =>
  inline(target, widgetUrl(base, o, location.origin), "PinkBunny cash-out", o.onEvent);
export const open = (o: EmbedOptions = {}) => popup(widgetUrl(base, o, location.origin), o.onEvent);
export const checkout = (target: string | Element, o: EmbedCheckoutOptions) =>
  inline(target, checkoutUrl(base, o, location.origin), "PinkBunny checkout", o.onEvent);
export const openCheckout = (o: EmbedCheckoutOptions) => popup(checkoutUrl(base, o, location.origin), o.onEvent);

const cashOutOf = (el: HTMLElement): WidgetOptions => ({
  amount: el.dataset.amount,
  route: el.dataset.route,
  chain: el.dataset.chain,
  lock: el.dataset.lock !== undefined,
});
const checkoutOf = (el: HTMLElement): CheckoutOptions => ({
  merchant: el.dataset.merchant ?? "",
  amount: el.dataset.amount ?? "",
  reference: el.dataset.reference,
  label: el.dataset.label,
  chain: el.dataset.chain,
});
const each = (selector: string, f: (el: HTMLElement) => void) =>
  document.querySelectorAll<HTMLElement>(selector).forEach(f);

// No-code use: data-pinkbunny and data-pinkbunny-checkout mount inline, the -open forms open a popup on click.
function auto() {
  each("[data-pinkbunny]", (el) => mount(el, cashOutOf(el)));
  each("[data-pinkbunny-open]", (el) => el.addEventListener("click", () => open(cashOutOf(el))));
  each("[data-pinkbunny-checkout]", (el) => checkout(el, checkoutOf(el)));
  each("[data-pinkbunny-checkout-open]", (el) => el.addEventListener("click", () => openCheckout(checkoutOf(el))));
}

(window as unknown as { PinkBunny: unknown }).PinkBunny = { mount, open, checkout, openCheckout };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", auto);
else auto();
