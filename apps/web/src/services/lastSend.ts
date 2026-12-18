// Remembers the last cash-out sent from another chain, so its waiting USDC can be paid out later.
export interface LastSend {
  chain: string;
  routeId: string;
  account: string;
  bankCode?: string;
  at: number;
}

const KEY = "pinkbunny:last";
const TTL_MS = 7 * 24 * 3600_000;
const CHAINS = new Set(["solana", "base", "ethereum"]);

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const valid = (s: Partial<LastSend> | null): s is LastSend =>
  !!s &&
  typeof s.chain === "string" &&
  CHAINS.has(s.chain) &&
  typeof s.routeId === "string" &&
  /^[a-z0-9-]{1,32}$/.test(s.routeId) &&
  typeof s.account === "string" &&
  s.account.length <= 40 &&
  (s.bankCode === undefined || (typeof s.bankCode === "string" && /^[A-Za-z0-9-]{1,20}$/.test(s.bankCode))) &&
  typeof s.at === "number";

/** Keeps one record in local storage. Blocked storage just means no prefill. */
export function lastSendStore(storage: Storage | undefined = globalThis.localStorage, now = () => Date.now()) {
  const safe = <T>(f: () => T): T | undefined => {
    try {
      return storage ? f() : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    save: (s: Omit<LastSend, "at">) => safe(() => storage!.setItem(KEY, JSON.stringify({ ...s, at: now() }))),
    load(): LastSend | undefined {
      const raw = safe(() => storage!.getItem(KEY));
      const s = raw ? (safe(() => JSON.parse(raw) as Partial<LastSend> | null) ?? null) : null;
      return valid(s) && now() - s.at < TTL_MS ? s : undefined;
    },
    clear: () => safe(() => storage!.removeItem(KEY)),
  };
}
