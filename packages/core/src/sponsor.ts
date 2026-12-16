// Sponsored Stellar account: the user holds no XLM.
import { Account, Asset, BASE_FEE, Keypair, Operation, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR } from "./constants.js";

export const testnetUsdc = () => new Asset("USDC", STELLAR.usdcIssuer);

export function buildSponsoredAccountTx(opts: {
  sponsor: Account; // loaded sponsor account (sequence number from Horizon)
  newAccount: string; // G... made client-side
  passphrase?: string;
  timeoutSec?: number;
}): Transaction {
  const { sponsor, newAccount } = opts;
  return new TransactionBuilder(sponsor, { fee: BASE_FEE, networkPassphrase: opts.passphrase ?? STELLAR.passphrase })
    .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: newAccount }))
    .addOperation(Operation.createAccount({ destination: newAccount, startingBalance: "0" }))
    .addOperation(Operation.changeTrust({ asset: testnetUsdc(), source: newAccount }))
    .addOperation(Operation.endSponsoringFutureReserves({ source: newAccount }))
    .setTimeout(opts.timeoutSec ?? 120)
    .build();
}

/** Both the sponsor and the new account must sign. The user's key never leaves their device. */
export function signSponsored(tx: Transaction, sponsor: Keypair, user: Keypair): Transaction {
  tx.sign(sponsor, user);
  return tx;
}
