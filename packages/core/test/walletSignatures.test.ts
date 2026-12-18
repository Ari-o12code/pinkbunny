import { describe, expect, it } from "vitest";
import { Keypair, Networks, TransactionBuilder, WebAuth, type Transaction } from "@stellar/stellar-sdk";
import { addWalletSignatures } from "../src/signatures";

describe("addWalletSignatures", () => {
  const server = Keypair.random();
  const user = Keypair.random();
  const challenge = () =>
    TransactionBuilder.fromXDR(
      WebAuth.buildChallengeTx(server, user.publicKey(), "h.app", 300, Networks.TESTNET, "h.app"),
      Networks.TESTNET,
    ) as Transaction;

  it("adds the wallet's new signature once, keeping the server's single", () => {
    const tx = challenge();
    const back = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET) as Transaction;
    back.sign(user);
    expect(addWalletSignatures(tx, back)).toBe(true);
    expect(tx.signatures).toHaveLength(2);
  });

  it("refuses a different transaction", () => {
    const other = challenge();
    other.sign(user);
    expect(addWalletSignatures(challenge(), other)).toBe(false);
  });
});
