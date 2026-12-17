// Whether a transaction carries a valid signature from a key.
import { Buffer } from "buffer";
import { Keypair, type FeeBumpTransaction, type Transaction } from "@stellar/stellar-sdk";

type Sig = { signature: (() => Uint8Array) | { value: Uint8Array } };

// Parsed signatures are plain objects in this SDK version, so read either shape.
const bytes = (s: Sig) => Buffer.from(typeof s.signature === "function" ? s.signature() : s.signature.value);

export function signedBy(tx: Transaction | FeeBumpTransaction, publicKey: string): boolean {
  const key = Keypair.fromPublicKey(publicKey);
  const hash = tx.hash();
  return tx.signatures.some((s) => key.verify(hash, bytes(s as unknown as Sig)));
}
