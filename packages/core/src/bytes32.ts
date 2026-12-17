import { Buffer } from "buffer";
import { StrKey } from "@stellar/stellar-sdk";
import { PublicKey } from "@solana/web3.js";

/** A Stellar contract (C...) as the 32 bytes CCTP uses for mintRecipient/destinationCaller. */
export function contractToBytes32(c: string): Uint8Array {
  if (!StrKey.isValidContract(c)) throw new Error("not a contract strkey");
  return new Uint8Array(StrKey.decodeContract(c));
}

export function bytes32ToPublicKey(b: Uint8Array): PublicKey {
  if (b.length !== 32) throw new Error("need 32 bytes");
  return new PublicKey(b);
}

export function eq(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export const toHex = (b: Uint8Array) => Buffer.from(b).toString("hex");
export const fromHex = (h: string) => new Uint8Array(Buffer.from(h.replace(/^0x/, ""), "hex"));
