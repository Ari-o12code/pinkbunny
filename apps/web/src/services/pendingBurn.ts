// Remembers a burn until its USDC reaches Stellar, so a closed tab can finish it later.
import { StrKey } from "@stellar/stellar-sdk";

export interface PendingBurn {
  chain: string;
  tx: string;
  account: string;
  at: number;
}

export interface BurnStore {
  save(b: PendingBurn): void;
  load(): PendingBurn | undefined;
  clear(tx: string): void;
}

const KEY = "pinkbunny:burn";
export const BURN_TTL_MS = 24 * 3600_000;
const CHAINS = new Set(["solana", "base", "ethereum"]);

const valid = (b: Partial<PendingBurn> | null): b is PendingBurn =>
  !!b &&
  typeof b.chain === "string" &&
  CHAINS.has(b.chain) &&
  typeof b.tx === "string" &&
  /^(0x)?[0-9A-Za-z]{32,128}$/.test(b.tx) &&
  typeof b.account === "string" &&
  StrKey.isValidEd25519PublicKey(b.account) &&
  typeof b.at === "number";

/** Keeps one pending burn in local storage. Blocked storage just means no resume. */
export function localBurnStore(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined = globalThis.localStorage,
  now = () => Date.now(),
): BurnStore {
  const safe = <T>(f: () => T): T | undefined => {
    try {
      return storage ? f() : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    save: (b) => safe(() => storage!.setItem(KEY, JSON.stringify(b))),
    load() {
      const raw = safe(() => storage!.getItem(KEY));
      if (!raw) return undefined;
      const b = safe(() => JSON.parse(raw) as Partial<PendingBurn> | null) ?? null;
      if (valid(b) && now() - b.at < BURN_TTL_MS) return b;
      safe(() => storage!.removeItem(KEY));
      return undefined;
    },
    clear(tx) {
      if (this.load()?.tx === tx) safe(() => storage!.removeItem(KEY));
    },
  };
}
