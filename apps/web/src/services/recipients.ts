// Saved payout accounts for one-tap repeats. The list is encrypted with a non-extractable key kept in
// IndexedDB, so the stored text never holds an account number. Screens show only the last 4 digits.
import { fresh } from "../staleChunk";
export interface Recipient {
  id: string;
  routeId: string;
  account: string;
  bankCode?: string;
  bankName?: string;
}
export interface Vault {
  load(): Promise<Recipient[]>;
  add(r: Omit<Recipient, "id">): Promise<Recipient[]>;
  remove(id: string): Promise<Recipient[]>;
}
interface KeyHolder {
  get(): Promise<CryptoKey | undefined>;
  set(k: CryptoKey): Promise<void>;
}
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const SLOT = "pinkbunny:recipients";
const MAX = 5;
const AES = { name: "AES-GCM", length: 256 } as const;
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const last4 = (account: string) => `••${account.replace(/\s/g, "").slice(-4)}`;

export function recipientVault(keys: KeyHolder, store: Store | undefined, subtle: SubtleCrypto = crypto.subtle): Vault {
  const key = async () => {
    const k = await keys.get();
    if (k) return k;
    const made = await subtle.generateKey(AES, false, ["encrypt", "decrypt"]);
    await keys.set(made);
    return made;
  };
  const load = async (): Promise<Recipient[]> => {
    const sealed = store?.getItem(SLOT);
    if (!sealed) return [];
    try {
      const [iv, data] = sealed.split(".").map(unb64);
      const plain = await subtle.decrypt({ name: "AES-GCM", iv }, await key(), data);
      const list: unknown = JSON.parse(new TextDecoder().decode(plain));
      return Array.isArray(list) ? (list as Recipient[]).slice(0, MAX) : [];
    } catch {
      // A lost key or a tampered list: start again rather than show something wrong.
      store?.removeItem(SLOT);
      return [];
    }
  };
  const save = async (list: Recipient[]) => {
    if (!list.length) return (store?.removeItem(SLOT), list);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await subtle.encrypt(
      { name: "AES-GCM", iv },
      await key(),
      new TextEncoder().encode(JSON.stringify(list)),
    );
    store?.setItem(SLOT, `${b64(iv)}.${b64(new Uint8Array(data))}`);
    return list;
  };
  return {
    load,
    async add(r) {
      const rest = (await load()).filter((x) => !(x.routeId === r.routeId && x.account === r.account));
      return save([{ ...r, id: crypto.randomUUID() }, ...rest].slice(0, MAX));
    },
    async remove(id) {
      return save((await load()).filter((x) => x.id !== id));
    },
  };
}

export async function liveVault(): Promise<Vault> {
  const { indexedDbStore } = await fresh(() => import("./deviceKey"));
  return recipientVault(indexedDbStore<CryptoKey>("pinkbunny", "recipients"), globalThis.localStorage);
}
