// Shared by the widget page and embed.js. The widget takes options only from its URL and never acts on messages.
export const WIDGET_PATH = "/widget.html";
export const CHECKOUT_PATH = "/checkout.html";
export const MESSAGE_TYPE = "pinkbunny";

export interface WidgetOptions {
  amount?: string;
  route?: string;
  chain?: string;
  lock?: boolean;
}

export interface CheckoutOptions {
  merchant: string;
  amount: string;
  reference?: string;
  label?: string;
  chain?: string;
}

export type WidgetEvent =
  | { type: typeof MESSAGE_TYPE; event: "ready" | "done" | "error" }
  | { type: typeof MESSAGE_TYPE; event: "paid"; tx: string }
  | { type: typeof MESSAGE_TYPE; event: "stage"; stage: string }
  | { type: typeof MESSAGE_TYPE; event: "resize"; height: number };

const AMOUNT = /^\d{1,4}(\.\d{1,6})?$/;
const ID = /^[a-z0-9-]{1,20}$/;
const ACCOUNT = /^G[A-Z2-7]{55}$/;
// Fits a Stellar text memo.
const REFERENCE = /^[A-Za-z0-9_-]{1,28}$/;
const LABEL = /^[\p{L}\p{N} .,'&-]{1,40}$/u;
const TX = /^[0-9a-f]{64}$/;
const LOCAL = new Set(["localhost", "127.0.0.1"]);

/** The page's origin if it is a real https origin, or http on localhost. */
export function safeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const ok = u.protocol === "https:" || (u.protocol === "http:" && LOCAL.has(u.hostname));
    return ok && u.origin === raw ? u.origin : null;
  } catch {
    return null;
  }
}

export function widgetUrl(base: string, o: WidgetOptions, parent: string): string {
  const u = new URL(WIDGET_PATH, base);
  if (o.amount && AMOUNT.test(o.amount)) u.searchParams.set("amount", o.amount);
  if (o.route && ID.test(o.route)) u.searchParams.set("route", o.route);
  if (o.chain && ID.test(o.chain)) u.searchParams.set("chain", o.chain);
  if (o.lock) u.searchParams.set("lock", "1");
  const p = safeOrigin(parent);
  if (p) u.searchParams.set("parent", p);
  return u.toString();
}

export function checkoutUrl(base: string, o: CheckoutOptions, parent: string): string {
  const u = new URL(CHECKOUT_PATH, base);
  if (ACCOUNT.test(o.merchant)) u.searchParams.set("merchant", o.merchant);
  if (AMOUNT.test(o.amount)) u.searchParams.set("amount", o.amount);
  if (o.reference && REFERENCE.test(o.reference)) u.searchParams.set("reference", o.reference);
  if (o.label && LABEL.test(o.label)) u.searchParams.set("label", o.label);
  if (o.chain && ID.test(o.chain)) u.searchParams.set("chain", o.chain);
  const p = safeOrigin(parent);
  if (p) u.searchParams.set("parent", p);
  return u.toString();
}

/** Null when the merchant or amount is missing or malformed, so the page can refuse to take payment. */
export function readCheckoutParams(search: string, chains: readonly string[]) {
  const q = new URLSearchParams(search);
  const merchant = q.get("merchant") ?? "";
  const amount = q.get("amount") ?? "";
  const reference = q.get("reference") ?? "";
  const label = q.get("label") ?? "";
  const chain = q.get("chain") ?? "";
  const order =
    ACCOUNT.test(merchant) && AMOUNT.test(amount)
      ? {
          merchant,
          amount,
          reference: REFERENCE.test(reference) ? reference : "",
          label: LABEL.test(label) ? label : "",
          chainId: chains.includes(chain) ? chain : undefined,
        }
      : null;
  return { order, parent: safeOrigin(q.get("parent")) };
}

export function readWidgetParams(search: string, routes: readonly string[], chains: readonly string[]) {
  const q = new URLSearchParams(search);
  const amount = q.get("amount") ?? "";
  const route = q.get("route") ?? "";
  const chain = q.get("chain") ?? "";
  const preset = {
    amount: AMOUNT.test(amount) ? amount : undefined,
    routeId: routes.includes(route) ? route : undefined,
    chainId: chains.includes(chain) ? chain : undefined,
  };
  // Locking needs both an amount and a route, or the user could not fill the form.
  const lock = q.get("lock") === "1" && !!preset.amount && !!preset.routeId;
  return { preset: { ...preset, lock }, parent: safeOrigin(q.get("parent")) };
}

export function isWidgetEvent(d: unknown): d is WidgetEvent {
  if (typeof d !== "object" || d === null) return false;
  const e = d as Record<string, unknown>;
  if (e.type !== MESSAGE_TYPE) return false;
  if (e.event === "paid") return typeof e.tx === "string" && TX.test(e.tx);
  if (e.event === "stage") return typeof e.stage === "string" && ID.test(e.stage);
  if (e.event === "resize") return typeof e.height === "number" && e.height > 0 && e.height < 5000;
  return e.event === "ready" || e.event === "done" || e.event === "error";
}
