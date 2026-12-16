// Checks the attested message, then mints and forwards on Stellar.
import { Contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { DOMAIN, STELLAR } from "./constants.js";
import { contractToBytes32, eq, fromHex } from "./bytes32.js";
import { parseCctpMessage } from "./cctpMessage.js";
import { decodeForwarderHookData } from "./hookData.js";

export function checkAttestedMessage(
  messageHex: string,
  expect: { recipient: string; amount?: bigint; sourceDomain?: number },
) {
  const m = parseCctpMessage(fromHex(messageHex));
  const fwd = contractToBytes32(STELLAR.cctpForwarder);
  const problems: string[] = [];
  if (m.destinationDomain !== DOMAIN.stellar) problems.push("destination is not Stellar");
  if (m.sourceDomain !== (expect.sourceDomain ?? DOMAIN.solana)) problems.push("unexpected source domain");
  if (!eq(m.destinationCaller, fwd)) problems.push("destinationCaller is not the forwarder");
  if (!eq(m.burn.mintRecipient, fwd)) problems.push("mintRecipient is not the forwarder");
  if (!eq(m.recipient, contractToBytes32(STELLAR.messengerMinter)))
    problems.push("recipient is not Stellar TokenMessengerMinter");
  const h = decodeForwarderHookData(m.burn.hookData);
  if (h.recipient !== expect.recipient) problems.push("hook recipient differs");
  if (expect.amount !== undefined && m.burn.amount !== expect.amount) problems.push("amount differs");
  return { ok: problems.length === 0, problems, parsed: m, netAmount: m.burn.amount - m.burn.feeExecuted };
}

export function mintAndForwardOp(messageHex: string, attestationHex: string): xdr.Operation {
  const c = new Contract(STELLAR.cctpForwarder);
  return c.call(
    "mint_and_forward",
    nativeToScVal(Buffer.from(fromHex(messageHex)), { type: "bytes" }),
    nativeToScVal(Buffer.from(fromHex(attestationHex)), { type: "bytes" }),
  );
}
