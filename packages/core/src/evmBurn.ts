// Approve and depositForBurnWithHook calls for Base and Ethereum, per Circle's stellar-cctp examples.
import { decodeFunctionData, encodeFunctionData, getAddress, parseAbi, type Hex } from "viem";
import { DOMAIN, EVM, STELLAR, type EvmChain } from "./constants.js";
import { STANDARD_PLAN, checkFeeTerms, type BridgePlan } from "./bridgeFee.js";
import { contractToBytes32, eq, fromHex, toHex } from "./bytes32.js";
import { decodeForwarderHookData, encodeForwarderHookData } from "./hookData.js";

export const EVM_ABI = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)",
]);

export interface EvmCall {
  to: Hex;
  data: Hex;
}

export interface EvmBurnInput {
  chain: EvmChain;
  amount: bigint; // USDC base units (6 decimals)
  recipient: string; // the user's Stellar account
  plan?: BridgePlan;
}

const hex = (b: Uint8Array): Hex => `0x${toHex(b)}`;

export function buildEvmBurn({ chain, amount, recipient, plan = STANDARD_PLAN }: EvmBurnInput): [EvmCall, EvmCall] {
  const c = EVM[chain];
  const fwd = hex(contractToBytes32(STELLAR.cctpForwarder));
  const approve = encodeFunctionData({ abi: EVM_ABI, functionName: "approve", args: [c.messengerV2, amount] });
  const burn = encodeFunctionData({
    abi: EVM_ABI,
    functionName: "depositForBurnWithHook",
    args: [
      amount,
      DOMAIN.stellar,
      fwd,
      c.usdc,
      fwd,
      plan.maxFee,
      plan.finality,
      hex(encodeForwarderHookData(recipient)),
    ],
  });
  return [
    { to: c.usdc, data: approve },
    { to: c.messengerV2, data: burn },
  ];
}

export class EvmBurnGuardError extends Error {}

// Rejects any EVM burn that could strand funds.
export function guardEvmBurn(chain: EvmChain, call: EvmCall, expectedRecipient: string, maxAmount?: bigint): void {
  const fail = (m: string): never => {
    throw new EvmBurnGuardError(m);
  };
  const c = EVM[chain];
  if (getAddress(call.to) !== getAddress(c.messengerV2)) fail("wrong contract");
  const { functionName, args } = decodeFunctionData({ abi: EVM_ABI, data: call.data });
  if (functionName !== "depositForBurnWithHook") fail("not a depositForBurnWithHook call");
  const [amount, domain, mintRecipient, burnToken, destinationCaller, maxFee, finality, hookData] = args as readonly [
    bigint,
    number,
    Hex,
    Hex,
    Hex,
    bigint,
    number,
    Hex,
  ];
  const fwd = contractToBytes32(STELLAR.cctpForwarder);
  if (domain !== DOMAIN.stellar) fail(`destination domain ${domain}, expected ${DOMAIN.stellar}`);
  if (getAddress(burnToken) !== getAddress(c.usdc)) fail("burn token is not USDC");
  if (!eq(fromHex(mintRecipient), fwd)) fail("mintRecipient is not the Stellar CCTP forwarder");
  if (!eq(fromHex(destinationCaller), fwd)) fail("destinationCaller is not the Stellar CCTP forwarder");
  const h = decodeForwarderHookData(fromHex(hookData));
  if (h.version !== 0) fail("hook version is not 0");
  if (h.recipient !== expectedRecipient) fail("hook recipient is not the expected Stellar account");
  if (amount <= 0n) fail("amount must be positive");
  if (maxAmount !== undefined && amount > maxAmount) fail("amount over the test cap");
  checkFeeTerms(amount, maxFee, finality, fail);
}
