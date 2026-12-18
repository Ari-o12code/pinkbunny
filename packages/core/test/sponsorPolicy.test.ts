import { describe, expect, it } from "vitest";
import { Account, Asset, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  buildSponsoredAccountTx,
  checkSponsoredAccountTx,
  checkSponsoredInvoke,
  mintAndForwardOp,
  SponsorMeter,
  SponsorPolicyError,
  STELLAR,
  signedBy,
  testnetUsdc,
} from "../src/index.js";

const sponsor = Keypair.random().publicKey();
const user = Keypair.random().publicKey();
const acct = () => new Account(sponsor, "1");
const build = (ops: any[], fee = "100") => {
  const b = new TransactionBuilder(acct(), { fee, networkPassphrase: STELLAR.passphrase });
  ops.forEach((o) => b.addOperation(o));
  return b.setTimeout(60).build();
};
const opening = (over: { trust?: Asset; balance?: string } = {}) => [
  Operation.beginSponsoringFutureReserves({ sponsoredId: user }),
  Operation.createAccount({ destination: user, startingBalance: over.balance ?? "0" }),
  Operation.changeTrust({ asset: over.trust ?? testnetUsdc(), source: user }),
  Operation.endSponsoringFutureReserves({ source: user }),
];

describe("sponsor signing policy", () => {
  it("accepts the account-opening transaction we build", () =>
    expect(checkSponsoredAccountTx(buildSponsoredAccountTx({ sponsor: acct(), newAccount: user }), sponsor)).toBe(
      user,
    ));

  it.each([
    ["an extra payment", [...opening(), Operation.payment({ destination: user, asset: Asset.native(), amount: "5" })]],
    ["a funded account", opening({ balance: "10" })],
    ["another asset", opening({ trust: new Asset("USDC", Keypair.random().publicKey()) })],
    ["a missing end", opening().slice(0, 3)],
  ])("refuses %s", (_l, ops) => expect(() => checkSponsoredAccountTx(build(ops), sponsor)).toThrow(SponsorPolicyError));

  it("refuses a high fee or another source", () => {
    expect(() => checkSponsoredAccountTx(build(opening(), "1000000"), sponsor)).toThrow("fee over cap");
    expect(() => checkSponsoredAccountTx(build(opening()), Keypair.random().publicKey())).toThrow("source");
  });

  it("only pays for mint_and_forward on the forwarder", () => {
    expect(() => checkSponsoredInvoke(build([mintAndForwardOp("ab", "cd")]))).not.toThrow();
    const other = Operation.invokeContractFunction({ contract: STELLAR.usdcContract, function: "transfer", args: [] });
    expect(() => checkSponsoredInvoke(build([other]))).toThrow("only mint_and_forward");
    expect(() => checkSponsoredInvoke(build(opening()))).toThrow("unexpected operations");
  });

  it("caps the contract call fee separately", () => {
    expect(() => checkSponsoredInvoke(build([mintAndForwardOp("ab", "cd")], "50000000"))).not.toThrow();
    expect(() => checkSponsoredInvoke(build([mintAndForwardOp("ab", "cd")], "50000001"))).toThrow("fee over cap");
  });
});

describe("sponsor meter", () => {
  it("limits each client per hour and resets after an hour", () => {
    let t = Date.parse("2026-12-16T10:00:00Z");
    const m = new SponsorMeter(
      {
        maxFeeStroops: 1000,
        maxInvokeFeeStroops: 1000,
        dailyBudgetStroops: 1e12,
        perClientPerHour: 2,
        sweepPerHour: 0,
      },
      () => t,
    );
    m.charge("a", "invoke", 100);
    m.charge("a", "invoke", 100);
    expect(() => m.charge("a", "invoke", 100)).toThrow("rate limited");
    m.charge("b", "invoke", 100);
    t += 3_600_001;
    expect(() => m.charge("a", "invoke", 100)).not.toThrow();
  });

  it("leaves payment fee bumps out of the hourly count but inside the budget", () => {
    const m = new SponsorMeter({
      maxFeeStroops: 1000,
      maxInvokeFeeStroops: 1000,
      dailyBudgetStroops: 1000,
      perClientPerHour: 1,
      sweepPerHour: 0,
    });
    m.charge("a", "payment", 100);
    m.charge("a", "payment", 100);
    m.charge("a", "invoke", 100);
    expect(() => m.charge("a", "invoke", 100)).toThrow("rate limited");
    m.charge("a", "payment", 100);
    expect(m.spentToday).toBe(400);
    expect(() => m.charge("a", "payment", 700)).toThrow("daily budget spent");
  });

  it("stops at the daily budget and resets the next day", () => {
    let t = Date.parse("2026-12-16T23:00:00Z");
    const m = new SponsorMeter(
      {
        maxFeeStroops: 1000,
        maxInvokeFeeStroops: 1000,
        dailyBudgetStroops: 25_000_000,
        perClientPerHour: 99,
        sweepPerHour: 0,
      },
      () => t,
    );
    m.charge("a", "account", 100); // two reserves
    expect(m.spentToday).toBe(20_000_100);
    expect(() => m.charge("b", "account", 100)).toThrow("daily budget spent");
    t += 2 * 3_600_000;
    expect(() => m.charge("b", "account", 100)).not.toThrow();
  });
});

describe("signedBy", () => {
  it("finds a valid signature and ignores a forged one", () => {
    const k = Keypair.random();
    const tx = build(opening());
    expect(signedBy(tx, k.publicKey())).toBe(false);
    tx.sign(k);
    expect(signedBy(tx, k.publicKey())).toBe(true);
    expect(signedBy(tx, Keypair.random().publicKey())).toBe(false);
  });
});
