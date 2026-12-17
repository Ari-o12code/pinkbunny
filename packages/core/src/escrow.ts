// P2P escrow calls: what the sponsor fee-bumps and what a device checks before it signs.
import { Buffer } from "buffer";
import { Address, nativeToScVal, Operation, scValToNative, StrKey, xdr, type Transaction } from "@stellar/stellar-sdk";
import { SponsorPolicyError, DEFAULT_LIMITS } from "./sponsorPolicy.js";

export type EscrowFn = "open" | "release" | "refund";
export const ESCROW_FNS: readonly EscrowFn[] = ["open", "release", "refund"];
export const ESCROW_FEE_BPS = 50;
export const ESCROW_TIMEOUT_SECS = 3600;
const MIN_OPEN_UNITS = 400_000n; // 0.04 USDC, 7 decimals
const MAX_OPEN_UNITS = 5000n * 10_000_000n;

/** USDC amount as Stellar base units (7 decimals), or null if it is not a plain amount up to 9999. */
export function usdcUnits7(s: string): bigint | null {
  if (!/^\d{1,4}(\.\d{1,7})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0"));
}

export interface EscrowOpen {
  user: string;
  lp: string;
  amount: bigint; // USDC base units, 7 decimals
  payoutRef: Uint8Array; // 32 bytes
}

export function escrowOp(contract: string, fn: "open", a: EscrowOpen): xdr.Operation;
export function escrowOp(contract: string, fn: "release" | "refund", id: bigint): xdr.Operation;
export function escrowOp(contract: string, fn: EscrowFn, a: EscrowOpen | bigint): xdr.Operation {
  const args =
    typeof a === "bigint"
      ? [nativeToScVal(a, { type: "u64" })]
      : [
          new Address(a.user).toScVal(),
          new Address(a.lp).toScVal(),
          nativeToScVal(a.amount, { type: "i128" }),
          xdr.ScVal.scvBytes(Buffer.from(a.payoutRef)),
        ];
  return Operation.invokeContractFunction({ contract, function: fn, args });
}

// Parsed shape of a contract call in this SDK version.
interface ParsedInvoke {
  type: string;
  source?: string;
  func: {
    invokeContract?: {
      contractAddress: { contractId?: { value: Uint8Array } };
      functionName: unknown;
      args: xdr.ScVal[];
    };
  };
  auth?: { credentials: { type: string } }[];
}

export interface EscrowCall {
  user: string;
  fn: EscrowFn;
  open?: EscrowOpen;
  id?: bigint;
}

const fail = (why: string): never => {
  throw new SponsorPolicyError(why);
};

/** A user's call to the PinkBunny escrow: open for a listed LP, release or refund. Nothing else is sponsored. */
export function checkEscrowCall(
  tx: Transaction,
  q: { contract: string; lps: ReadonlySet<string>; sponsor: string },
  limits = DEFAULT_LIMITS,
): EscrowCall {
  if (Number(tx.fee) > limits.maxInvokeFeeStroops) fail(`fee over cap (${tx.fee} stroops)`);
  const ops = tx.operations as unknown as ParsedInvoke[];
  const op = ops[0];
  if (ops.length !== 1 || op.type !== "invokeHostFunction") return fail("unexpected operations");
  const user = tx.source;
  if (user === q.sponsor || !StrKey.isValidEd25519PublicKey(user)) fail("call must come from the user");
  if (op.source && op.source !== user) fail("call must come from the user");
  const call = op.func.invokeContract;
  const id = call?.contractAddress.contractId?.value;
  if (!call || !id) return fail("not a contract call");
  if (StrKey.encodeContract(Buffer.from(id)) !== q.contract) fail("not the escrow contract");
  const fn = String(call.functionName) as EscrowFn;
  if (!ESCROW_FNS.includes(fn)) fail("function not sponsored");
  // Only the user's own signature authorizes the call, so the sponsor never pays for someone else's approval.
  for (const a of op.auth ?? [])
    if (a.credentials.type !== "sorobanCredentialsSourceAccount") fail("unexpected authorization");

  const args = call.args.map((v) => scValToNative(v) as unknown);
  if (fn === "open") {
    if (args.length !== 4) return fail("bad arguments");
    const [u, lp, amount, ref] = args;
    if (u !== user) fail("order must be for the signer");
    if (typeof lp !== "string" || !q.lps.has(lp)) fail("unknown liquidity provider");
    if (typeof amount !== "bigint" || amount < MIN_OPEN_UNITS || amount > MAX_OPEN_UNITS) fail("amount out of range");
    if (!(ref instanceof Uint8Array) || ref.length !== 32) fail("bad payout reference");
    return { user, fn, open: { user, lp: lp as string, amount: amount as bigint, payoutRef: ref as Uint8Array } };
  }
  if (args.length !== 1 || typeof args[0] !== "bigint") return fail("bad arguments");
  return { user, fn, id: args[0] };
}
