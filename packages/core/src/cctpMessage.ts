// CCTP V2 message layout, per circlefin/stellar-cctp cctp-utils.
import { Buffer } from "buffer";
export interface ParsedMessage {
  version: number;
  sourceDomain: number;
  destinationDomain: number;
  nonce: Uint8Array;
  sender: Uint8Array;
  recipient: Uint8Array;
  destinationCaller: Uint8Array;
  minFinalityThreshold: number;
  finalityThresholdExecuted: number;
  burn: {
    version: number;
    burnToken: Uint8Array;
    mintRecipient: Uint8Array;
    amount: bigint;
    messageSender: Uint8Array;
    maxFee: bigint;
    feeExecuted: bigint;
    expirationBlock: bigint;
    hookData: Uint8Array;
  };
}

const u256 = (b: Uint8Array) => BigInt("0x" + (Buffer.from(b).toString("hex") || "0"));

export function parseCctpMessage(m: Uint8Array): ParsedMessage {
  if (m.length < 148 + 228) throw new Error("message too short");
  const dv = new DataView(m.buffer, m.byteOffset, m.byteLength);
  const b = m.subarray(148);
  const bv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return {
    version: dv.getUint32(0),
    sourceDomain: dv.getUint32(4),
    destinationDomain: dv.getUint32(8),
    nonce: m.slice(12, 44),
    sender: m.slice(44, 76),
    recipient: m.slice(76, 108),
    destinationCaller: m.slice(108, 140),
    minFinalityThreshold: dv.getUint32(140),
    finalityThresholdExecuted: dv.getUint32(144),
    burn: {
      version: bv.getUint32(0),
      burnToken: b.slice(4, 36),
      mintRecipient: b.slice(36, 68),
      amount: u256(b.subarray(68, 100)),
      messageSender: b.slice(100, 132),
      maxFee: u256(b.subarray(132, 164)),
      feeExecuted: u256(b.subarray(164, 196)),
      expirationBlock: u256(b.subarray(196, 228)),
      hookData: b.slice(228),
    },
  };
}

/** Test helper and fixture builder: the inverse of parseCctpMessage. */
export function buildCctpMessage(p: Omit<ParsedMessage, "burn"> & { burn: ParsedMessage["burn"] }): Uint8Array {
  const out = new Uint8Array(148 + 228 + p.burn.hookData.length);
  const dv = new DataView(out.buffer);
  const w256 = (o: number, v: bigint) => out.set(Buffer.from(v.toString(16).padStart(64, "0"), "hex"), o);
  dv.setUint32(0, p.version);
  dv.setUint32(4, p.sourceDomain);
  dv.setUint32(8, p.destinationDomain);
  out.set(p.nonce, 12);
  out.set(p.sender, 44);
  out.set(p.recipient, 76);
  out.set(p.destinationCaller, 108);
  dv.setUint32(140, p.minFinalityThreshold);
  dv.setUint32(144, p.finalityThresholdExecuted);
  const o = 148;
  dv.setUint32(o, p.burn.version);
  out.set(p.burn.burnToken, o + 4);
  out.set(p.burn.mintRecipient, o + 36);
  w256(o + 68, p.burn.amount);
  out.set(p.burn.messageSender, o + 100);
  w256(o + 132, p.burn.maxFee);
  w256(o + 164, p.burn.feeExecuted);
  w256(o + 196, p.burn.expirationBlock);
  out.set(p.burn.hookData, o + 228);
  return out;
}
