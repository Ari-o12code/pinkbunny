// SPL token helpers, without @solana/spl-token and its unpatched bigint-buffer.
import { type Connection, PublicKey } from "@solana/web3.js";

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export async function associatedTokenAddress(mint: PublicKey, owner: PublicKey): Promise<PublicKey> {
  const [ata] = await PublicKey.findProgramAddress(
    [owner.toBytes(), TOKEN_PROGRAM_ID.toBytes(), mint.toBytes()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  return ata;
}

// Base units held, or 0 if the account does not exist yet.
export async function tokenBalance(conn: Connection, account: PublicKey): Promise<bigint> {
  try {
    return BigInt((await conn.getTokenAccountBalance(account)).value.amount);
  } catch {
    return 0n;
  }
}
