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

/**
 * Copies a wallet's signatures onto `tx`. Wallets return every signature, including ones `tx` already had,
 * such as an anchor's on a sign-in challenge, so each is added once. False if the wallet changed the transaction.
 */
export function addWalletSignatures(tx: Transaction, signed: Transaction): boolean {
  const same = Buffer.from(signed.hash()).equals(Buffer.from(tx.hash()));
  if (!same) return false;
  const had = new Set(tx.signatures.map((s) => bytes(s as unknown as Sig).toString("hex")));
  for (const s of signed.signatures) if (!had.has(bytes(s as unknown as Sig).toString("hex"))) tx.signatures.push(s);
  return true;
}
