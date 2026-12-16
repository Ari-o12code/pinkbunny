// Forwarder hook data: 24 zero bytes, u32 version (0), u32 length, recipient strkey.
import { StrKey } from "@stellar/stellar-sdk";

export function isStellarRecipient(s: string): boolean {
  return StrKey.isValidEd25519PublicKey(s) || StrKey.isValidMed25519PublicKey(s) || StrKey.isValidContract(s);
}

export function encodeForwarderHookData(recipient: string, extra: Uint8Array = new Uint8Array()): Uint8Array {
  if (!isStellarRecipient(recipient)) throw new Error("hookData: recipient is not a G, M or C address");
  const r = new TextEncoder().encode(recipient);
  const out = new Uint8Array(32 + r.length + extra.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(24, 0, false);
  dv.setUint32(28, r.length, false);
  out.set(r, 32);
  out.set(extra, 32 + r.length);
  return out;
}

export function decodeForwarderHookData(h: Uint8Array): { version: number; recipient: string; extra: Uint8Array } {
  if (h.length < 32) throw new Error("hookData: too short");
  const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
  const version = dv.getUint32(24, false);
  const len = dv.getUint32(28, false);
  if (32 + len > h.length) throw new Error("hookData: length runs past end");
  const recipient = new TextDecoder().decode(h.subarray(32, 32 + len));
  return { version, recipient, extra: h.subarray(32 + len) };
}
