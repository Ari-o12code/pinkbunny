import { describe, expect, it } from "vitest";
import { Account, Address, Keypair, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { checkEscrowCall, escrowOp, SponsorPolicyError, STELLAR } from "../src/index.js";

const contract = "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY";
const user = Keypair.random().publicKey();
const lp = Keypair.random().publicKey();
const sponsor = Keypair.random().publicKey();
const q = { contract, lps: new Set([lp]), sponsor };
const ref = new Uint8Array(32).fill(7);

const build = (op: xdr.Operation, source = user, fee = "100") =>
  TransactionBuilder.fromXDR(
    new TransactionBuilder(new Account(source, "1"), { fee, networkPassphrase: STELLAR.passphrase })
      .addOperation(op)
      .setTimeout(60)
      .build()
      .toXDR(),
    STELLAR.passphrase,
  ) as import("@stellar/stellar-sdk").Transaction;

const open = (over: Partial<{ user: string; lp: string; amount: bigint; payoutRef: Uint8Array }> = {}) =>
  escrowOp(contract, "open", { user, lp, amount: 20_000_000n, payoutRef: ref, ...over });

const refused = (f: () => unknown, why: string) => {
  expect(f).toThrow(SponsorPolicyError);
  expect(f).toThrow(why);
};

describe("escrow call policy", () => {
  it("accepts an open for a listed LP and reads its arguments", () => {
    const c = checkEscrowCall(build(open()), q);
    expect(c.fn).toBe("open");
    expect(c.open?.amount).toBe(20_000_000n);
    expect(c.open?.lp).toBe(lp);
    expect(Buffer.from(c.open!.payoutRef).equals(Buffer.from(ref))).toBe(true);
  });

  it("accepts release and refund with an order id", () => {
    expect(checkEscrowCall(build(escrowOp(contract, "release", 4n)), q)).toMatchObject({ fn: "release", id: 4n });
    expect(checkEscrowCall(build(escrowOp(contract, "refund", 4n)), q)).toMatchObject({ fn: "refund", id: 4n });
  });

  it("refuses other contracts, functions and LPs", () => {
    refused(() => checkEscrowCall(build(open()), { ...q, contract: STELLAR.cctpForwarder }), "not the escrow contract");
    const resolve = Operation.invokeContractFunction({ contract, function: "resolve", args: [] });
    refused(() => checkEscrowCall(build(resolve), q), "function not sponsored");
    refused(() => checkEscrowCall(build(open({ lp: Keypair.random().publicKey() })), q), "unknown liquidity provider");
  });

  it("refuses an order for someone other than the signer", () => {
    refused(
      () => checkEscrowCall(build(open({ user: Keypair.random().publicKey() })), q),
      "order must be for the signer",
    );
  });

  it("refuses the sponsor as source and amounts out of range", () => {
    refused(() => checkEscrowCall(build(open({ user: sponsor }), sponsor), q), "call must come from the user");
    refused(() => checkEscrowCall(build(open({ amount: 9_999_999n })), q), "amount out of range");
    refused(() => checkEscrowCall(build(open({ amount: 50_000_000_001n })), q), "amount out of range");
  });

  it("refuses address credentials, so the sponsor pays only for the user's own approval", () => {
    const inv = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(contract).toScAddress(),
          functionName: "open",
          args: [],
        }),
      ),
      subInvocations: [],
    });
    const cred = xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(lp).toScAddress(),
        nonce: xdr.Int64.fromString("1"),
        signatureExpirationLedger: 1,
        signature: xdr.ScVal.scvVoid(),
      }),
    );
    const withAuth = Operation.invokeContractFunction({
      contract,
      function: "release",
      args: [xdr.ScVal.scvU64(xdr.Uint64.fromString("1"))],
      auth: [new xdr.SorobanAuthorizationEntry({ credentials: cred, rootInvocation: inv })],
    });
    refused(() => checkEscrowCall(build(withAuth), q), "unexpected authorization");
  });

  it("refuses fees over the cap", () => {
    refused(() => checkEscrowCall(build(open(), user, "60000000"), q), "fee over cap");
  });
});
