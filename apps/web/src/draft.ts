// Keeps the form across a reload for a new version, so nobody types their details twice. Read once, then gone.
const KEY = "pinkbunny:draft";
const TTL_MS = 10 * 60_000;

export interface Draft {
  chainId?: string;
  routeId?: string;
  amount?: string;
  account?: string;
  bankCode?: string;
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Storage | undefined => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

const text = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : undefined);

export function saveDraft(d: Draft, s = store(), now = Date.now()) {
  try {
    s?.setItem(KEY, JSON.stringify({ ...d, at: now }));
  } catch {
    // Blocked storage only means the form starts empty.
  }
}

export function takeDraft(s = store(), now = Date.now()): Draft | undefined {
  try {
    const raw = s?.getItem(KEY);
    s?.removeItem(KEY);
    if (!raw) return undefined;
    const d = JSON.parse(raw) as Record<string, unknown> | null;
    if (!d || typeof d.at !== "number" || now - d.at > TTL_MS || d.at > now) return undefined;
    return {
      chainId: text(d.chainId, 16),
      routeId: text(d.routeId, 32),
      amount: text(d.amount, 24),
      account: text(d.account, 40),
      bankCode: text(d.bankCode, 20),
    };
  } catch {
    return undefined;
  }
}

let page: { draft?: Draft } | undefined;
/** The draft this page load started with, read once however many forms ask. */
export const pageDraft = () => (page ??= { draft: takeDraft() }).draft;
