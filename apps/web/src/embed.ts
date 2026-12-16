// embed.js: puts the PinkBunny cash-out widget on any page, inline or in a popup.
import { isWidgetEvent, widgetUrl, type WidgetEvent, type WidgetOptions } from "./embedProtocol";

export type EmbedOptions = WidgetOptions & { onEvent?: (e: WidgetEvent) => void };

const script = document.currentScript as HTMLScriptElement | null;
const base = new URL(script?.src ?? location.href).origin;

function listen(source: () => Window | null, frame: HTMLIFrameElement | null, onEvent?: EmbedOptions["onEvent"]) {
  const h = (e: MessageEvent) => {
    if (e.origin !== base || e.source !== source() || !isWidgetEvent(e.data)) return;
    if (e.data.event === "resize" && frame) frame.style.height = `${Math.min(e.data.height + 4, 1200)}px`;
    onEvent?.(e.data);
  };
  window.addEventListener("message", h);
  return () => window.removeEventListener("message", h);
}

export function mount(target: string | Element, o: EmbedOptions = {}) {
  const el = typeof target === "string" ? document.querySelector(target) : target;
  if (!el) throw new Error("PinkBunny: nothing to mount in");
  const frame = document.createElement("iframe");
  frame.src = widgetUrl(base, o, location.origin);
  frame.title = "PinkBunny cash-out";
  Object.assign(frame.style, { width: "100%", maxWidth: "460px", height: "680px", border: "0", display: "block" });
  el.replaceChildren(frame);
  const stop = listen(() => frame.contentWindow, frame, o.onEvent);
  return {
    destroy() {
      stop();
      frame.remove();
    },
  };
}

export function open(o: EmbedOptions = {}) {
  const w = window.open(widgetUrl(base, o, location.origin), "pinkbunny", "popup,width=480,height=780");
  if (!w) throw new Error("PinkBunny: the popup was blocked");
  const stop = listen(() => w, null, o.onEvent);
  return {
    close() {
      stop();
      w.close();
    },
  };
}

const optionsOf = (el: HTMLElement): WidgetOptions => ({
  amount: el.dataset.amount,
  route: el.dataset.route,
  chain: el.dataset.chain,
  lock: el.dataset.lock !== undefined,
});

// No-code use: <div data-pinkbunny> mounts inline, <button data-pinkbunny-open> opens a popup.
function auto() {
  document.querySelectorAll<HTMLElement>("[data-pinkbunny]").forEach((el) => mount(el, optionsOf(el)));
  document
    .querySelectorAll<HTMLElement>("[data-pinkbunny-open]")
    .forEach((el) => el.addEventListener("click", () => open(optionsOf(el))));
}

(window as unknown as { PinkBunny: unknown }).PinkBunny = { mount, open };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", auto);
else auto();
