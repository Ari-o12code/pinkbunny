// Rejects any burn that could strand funds.
import { TransactionInstruction } from "@solana/web3.js";
import { DOMAIN, SOLANA, STELLAR } from "./constants.js";
import { contractToBytes32, eq } from "./bytes32.js";
import { decodeBurnParams } from "./solanaBurn.js";
import { decodeForwarderHookData } from "./hookData.js";
import { checkFeeTerms } from "./bridgeFee.js";

export interface GuardContext {
  expectedRecipient: string; // the user's hidden Stellar account
  recipientHasTrustline: boolean; // checked live before calling the guard
  maxAmount?: bigint;
}

export class BurnGuardError extends Error {}

export function guardBurn(ix: TransactionInstruction, ctx: GuardContext): void {
  const fail = (m: string): never => {
    throw new BurnGuardError(m);
  };
  if (ix.programId.toBase58() !== SOLANA.messengerMinterV2) fail("wrong program");
  const p = decodeBurnParams(new Uint8Array(ix.data));
  const fwd = contractToBytes32(STELLAR.cctpForwarder);
  if (p.destinationDomain !== DOMAIN.stellar)
    fail(`destination domain ${p.destinationDomain}, expected ${DOMAIN.stellar}`);
  if (!eq(p.mintRecipient, fwd)) fail("mintRecipient is not the Stellar CCTP forwarder");
  if (!eq(p.destinationCaller, fwd)) fail("destinationCaller is not the Stellar CCTP forwarder");
  const h = decodeForwarderHookData(p.hookData);
  if (h.version !== 0) fail("hook version is not 0");
  if (!p.hookData.subarray(0, 24).every((b) => b === 0)) fail("hook reserved bytes are not zero");
  if (h.recipient !== ctx.expectedRecipient) fail("hook recipient is not the expected Stellar account");
  if (h.recipient.startsWith("G") || h.recipient.startsWith("M")) {
    if (!ctx.recipientHasTrustline) fail("recipient has no USDC trustline yet");
  }
  if (p.amount <= 0n) fail("amount must be positive");
  if (ctx.maxAmount !== undefined && p.amount > ctx.maxAmount) fail("amount over the test cap");
  checkFeeTerms(p.amount, p.maxFee, p.minFinalityThreshold, fail);
}
