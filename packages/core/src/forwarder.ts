// Checks the attested message, then mints and forwards on Stellar.
import { Buffer } from "buffer";
import { Contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { PublicKey } from "@solana/web3.js";
import { DOMAIN, EVM, SOLANA, STELLAR } from "./constants.js";
import { contractToBytes32, eq, fromHex, toHex } from "./bytes32.js";
import { type ParsedMessage, parseCctpMessage } from "./cctpMessage.js";
import { decodeForwarderHookData } from "./hookData.js";

const evmBytes32 = (a: string) => {
  const out = new Uint8Array(32);
  out.set(fromHex(a), 12);
  return out;
};
const solBytes32 = (a: string) => new PublicKey(a).toBytes();

// Who may send to us, and with which token, per source domain.
export const SOURCES: Record<number, { messenger: Uint8Array; usdc: Uint8Array }> = {
  [DOMAIN.solana]: { messenger: solBytes32(SOLANA.messengerMinterV2), usdc: solBytes32(SOLANA.usdcMint) },
  [DOMAIN.baseSepolia]: { messenger: evmBytes32(EVM.baseSepolia.messengerV2), usdc: evmBytes32(EVM.baseSepolia.usdc) },
  [DOMAIN.ethereumSepolia]: {
    messenger: evmBytes32(EVM.ethereumSepolia.messengerV2),
    usdc: evmBytes32(EVM.ethereumSepolia.usdc),
  },
};

const CCTP_V2 = 1;

export function checkAttestedMessage(
  messageHex: string,
  expect: { recipient: string; amount?: bigint; maxAmount?: bigint; sourceDomain?: number },
) {
  const m = parseCctpMessage(fromHex(messageHex));
  const fwd = contractToBytes32(STELLAR.cctpForwarder);
  const sourceDomain = expect.sourceDomain ?? DOMAIN.solana;
  const src = SOURCES[sourceDomain];
  const problems: string[] = [];
  if (!src) problems.push("source domain not supported");
  if (m.version !== CCTP_V2 || m.burn.version !== CCTP_V2) problems.push("not a CCTP V2 burn");
  if (m.destinationDomain !== DOMAIN.stellar) problems.push("destination is not Stellar");
  if (m.sourceDomain !== sourceDomain) problems.push("unexpected source domain");
  if (src && !eq(m.sender, src.messenger)) problems.push("sender is not the source TokenMessenger");
  if (src && !eq(m.burn.burnToken, src.usdc)) problems.push("burn token is not USDC");
  if (!eq(m.destinationCaller, fwd)) problems.push("destinationCaller is not the forwarder");
  if (!eq(m.burn.mintRecipient, fwd)) problems.push("mintRecipient is not the forwarder");
  if (!eq(m.recipient, contractToBytes32(STELLAR.messengerMinter)))
    problems.push("recipient is not Stellar TokenMessengerMinter");
  let hookRecipient: string | undefined;
  try {
    hookRecipient = decodeForwarderHookData(m.burn.hookData).recipient;
  } catch {
    problems.push("hook data unreadable");
  }
  if (hookRecipient !== undefined && hookRecipient !== expect.recipient) problems.push("hook recipient differs");
  if (m.burn.amount <= 0n) problems.push("amount is zero");
  if (expect.amount !== undefined && m.burn.amount !== expect.amount) problems.push("amount differs");
  if (expect.maxAmount !== undefined && m.burn.amount > expect.maxAmount) problems.push("amount over cap");
  if (m.burn.feeExecuted > m.burn.maxFee || m.burn.feeExecuted >= m.burn.amount) problems.push("fee out of range");
  return {
    ok: problems.length === 0,
    problems,
    parsed: m,
    key: messageKey(m),
    netAmount: m.burn.amount - m.burn.feeExecuted,
  };
}

/** One key per CCTP message: source domain plus nonce. */
export const messageKey = (m: ParsedMessage) => `${m.sourceDomain}:${toHex(m.nonce)}`;

/**
 * Relayer-side replay guard. The Stellar MessageTransmitter also rejects a used nonce,
 * this stops us paying fees for, or crediting, the same burn twice.
 */
/** Claims each CCTP message once. The hosted relayer keeps claims in Postgres. */
export interface Replay {
  claim(key: string): boolean | Promise<boolean>;
  release(key: string): void | Promise<void>;
}

export class ReplayGuard implements Replay {
  private readonly seen = new Set<string>();
  constructor(private readonly store?: { has(k: string): boolean; add(k: string): void; delete?(k: string): void }) {}
  /** True the first time a key is claimed, false after. */
  claim(key: string): boolean {
    if (this.seen.has(key) || this.store?.has(key)) return false;
    this.seen.add(key);
    this.store?.add(key);
    return true;
  }
  /** Frees a key whose mint was never sent, so the user can retry. */
  release(key: string) {
    this.seen.delete(key);
    this.store?.delete?.(key);
  }
}

export function mintAndForwardOp(messageHex: string, attestationHex: string): xdr.Operation {
  const c = new Contract(STELLAR.cctpForwarder);
  return c.call(
    "mint_and_forward",
    nativeToScVal(Buffer.from(fromHex(messageHex)), { type: "bytes" }),
    nativeToScVal(Buffer.from(fromHex(attestationHex)), { type: "bytes" }),
  );
}
