// deposit_for_burn_with_hook, laid out per Circle's V2 IDL.
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { SOLANA } from "./constants.js";
import { TOKEN_PROGRAM_ID, associatedTokenAddress } from "./solanaToken.js";

export const DEPOSIT_FOR_BURN_WITH_HOOK_DISC = Uint8Array.from([111, 245, 62, 131, 204, 108, 223, 155]);

export interface BurnParams {
  amount: bigint; // 6-decimal units
  destinationDomain: number;
  mintRecipient: Uint8Array; // 32 bytes
  destinationCaller: Uint8Array; // 32 bytes
  maxFee: bigint;
  minFinalityThreshold: number;
  hookData: Uint8Array;
}

export function encodeBurnParams(p: BurnParams): Uint8Array {
  if (p.mintRecipient.length !== 32 || p.destinationCaller.length !== 32) throw new Error("addresses must be 32 bytes");
  if (p.amount <= 0n) throw new Error("amount must be positive");
  const out = new Uint8Array(8 + 8 + 4 + 32 + 32 + 8 + 4 + 4 + p.hookData.length);
  const dv = new DataView(out.buffer);
  let o = 0;
  out.set(DEPOSIT_FOR_BURN_WITH_HOOK_DISC, o);
  o += 8;
  dv.setBigUint64(o, p.amount, true);
  o += 8;
  dv.setUint32(o, p.destinationDomain, true);
  o += 4;
  out.set(p.mintRecipient, o);
  o += 32;
  out.set(p.destinationCaller, o);
  o += 32;
  dv.setBigUint64(o, p.maxFee, true);
  o += 8;
  dv.setUint32(o, p.minFinalityThreshold, true);
  o += 4;
  dv.setUint32(o, p.hookData.length, true);
  o += 4;
  out.set(p.hookData, o);
  return out;
}

export function decodeBurnParams(data: Uint8Array): BurnParams {
  const disc = data.subarray(0, 8);
  if (!disc.every((b, i) => b === DEPOSIT_FOR_BURN_WITH_HOOK_DISC[i]))
    throw new Error("not deposit_for_burn_with_hook");
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8;
  const amount = dv.getBigUint64(o, true);
  o += 8;
  const destinationDomain = dv.getUint32(o, true);
  o += 4;
  const mintRecipient = data.slice(o, o + 32);
  o += 32;
  const destinationCaller = data.slice(o, o + 32);
  o += 32;
  const maxFee = dv.getBigUint64(o, true);
  o += 8;
  const minFinalityThreshold = dv.getUint32(o, true);
  o += 4;
  const hlen = dv.getUint32(o, true);
  o += 4;
  if (o + hlen !== data.length) throw new Error("hook data length does not match instruction size");
  return {
    amount,
    destinationDomain,
    mintRecipient,
    destinationCaller,
    maxFee,
    minFinalityThreshold,
    hookData: data.slice(o, o + hlen),
  };
}

const utf8 = new TextEncoder();
const pda = async (seeds: (string | Uint8Array | PublicKey)[], program: PublicKey) =>
  (
    await PublicKey.findProgramAddress(
      seeds.map((s) => (typeof s === "string" ? utf8.encode(s) : s instanceof PublicKey ? s.toBytes() : s)),
      program,
    )
  )[0];

export async function burnAccounts(
  owner: PublicKey,
  eventData: PublicKey,
  destinationDomain: number,
  usdcMint = new PublicKey(SOLANA.usdcMint),
) {
  const mt = new PublicKey(SOLANA.messageTransmitterV2);
  const tmm = new PublicKey(SOLANA.messengerMinterV2);
  return {
    owner,
    eventRentPayer: owner,
    senderAuthorityPda: await pda(["sender_authority"], tmm),
    burnTokenAccount: await associatedTokenAddress(usdcMint, owner),
    denylistAccount: await pda(["denylist_account", owner], tmm),
    messageTransmitter: await pda(["message_transmitter"], mt),
    tokenMessenger: await pda(["token_messenger"], tmm),
    remoteTokenMessenger: await pda(["remote_token_messenger", String(destinationDomain)], tmm),
    tokenMinter: await pda(["token_minter"], tmm),
    localToken: await pda(["local_token", usdcMint], tmm),
    burnTokenMint: usdcMint,
    messageSentEventData: eventData,
    messageTransmitterProgram: mt,
    tokenMessengerMinterProgram: tmm,
    tokenProgram: TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
    eventAuthority: await pda(["__event_authority"], tmm),
    program: tmm,
  };
}

export async function buildDepositForBurnWithHook(
  owner: PublicKey,
  eventData: PublicKey,
  p: BurnParams,
): Promise<TransactionInstruction> {
  const a = await burnAccounts(owner, eventData, p.destinationDomain);
  const k = (pubkey: PublicKey, isWritable: boolean, isSigner: boolean) => ({ pubkey, isWritable, isSigner });
  return new TransactionInstruction({
    programId: a.tokenMessengerMinterProgram,
    data: encodeBurnParams(p),
    keys: [
      k(a.owner, false, true),
      k(a.eventRentPayer, true, true),
      k(a.senderAuthorityPda, false, false),
      k(a.burnTokenAccount, true, false),
      k(a.denylistAccount, false, false),
      k(a.messageTransmitter, true, false),
      k(a.tokenMessenger, false, false),
      k(a.remoteTokenMessenger, false, false),
      k(a.tokenMinter, false, false),
      k(a.localToken, true, false),
      k(a.burnTokenMint, true, false),
      k(a.messageSentEventData, true, true),
      k(a.messageTransmitterProgram, false, false),
      k(a.tokenMessengerMinterProgram, false, false),
      k(a.tokenProgram, false, false),
      k(a.systemProgram, false, false),
      k(a.eventAuthority, false, false),
      k(a.program, false, false),
    ],
  });
}
