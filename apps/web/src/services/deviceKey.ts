// The user's Stellar key is a non-extractable WebCrypto key: it signs on this device and cannot be read out.
import { StrKey } from "@stellar/stellar-sdk";
import type { TxSigner } from "@cashout/core/src/anchor";

export interface KeyStore {
  get(): Promise<CryptoKeyPair | undefined>;
  set(pair: CryptoKeyPair): Promise<void>;
}

const ED25519 = { name: "Ed25519" };
const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

export async function deviceSigner(store: KeyStore, subtle: SubtleCrypto = crypto.subtle): Promise<TxSigner> {
  let pair = await store.get();
  if (!pair) {
    pair = (await subtle.generateKey(ED25519, false, ["sign", "verify"])) as CryptoKeyPair;
    await store.set(pair);
  }
  const { privateKey } = pair;
  const pub = StrKey.encodeEd25519PublicKey(new Uint8Array(await subtle.exportKey("raw", pair.publicKey)));
  return {
    publicKey: () => pub,
    async signTx(tx) {
      const sig = new Uint8Array(await subtle.sign(ED25519, privateKey, tx.hash() as Uint8Array<ArrayBuffer>));
      tx.addSignature(pub, base64(sig));
    },
  };
}

/** The device account, or undefined when this device has none yet. Never creates a key. */
export async function devicePublicKey(store: KeyStore, subtle: SubtleCrypto = crypto.subtle) {
  const pair = await store.get();
  return pair && StrKey.encodeEd25519PublicKey(new Uint8Array(await subtle.exportKey("raw", pair.publicKey)));
}

/** Keeps a value in IndexedDB. CryptoKeys stay non-extractable when stored. */
export function indexedDbStore<T = CryptoKeyPair>(
  db = "pinkbunny",
  key = "stellar",
): { get(): Promise<T | undefined>; set(v: T): Promise<void> } {
  const open = () =>
    new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open(db, 1);
      r.onupgradeneeded = () => r.result.createObjectStore("keys");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => {
    const d = await open();
    return new Promise<T>((ok, fail) => {
      const r = f(d.transaction("keys", mode).objectStore("keys"));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    }).finally(() => d.close());
  };
  return {
    get: () => run("readonly", (s) => s.get(key) as IDBRequest<T | undefined>),
    set: async (v) => void (await run("readwrite", (s) => s.put(v, key))),
  };
}
