import { describe, expect, it } from "vitest";
import { Account, BASE_FEE, Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR, xlmToUsdcOp } from "../src/index.js";

describe("Stellar source", () => {
  const user = Keypair.random().publicKey();

  it("swaps XLM to an exact USDC amount into the user's own account", () => {
    const tx = new TransactionBuilder(new Account(user, "1"), { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
      .addOperation(xlmToUsdcOp({ account: user, usdcAmount: "25", maxXlm: "300" }))
      .setTimeout(60)
      .build();
    const op = tx.operations[0];
    expect(op.type).toBe("pathPaymentStrictReceive");
    if (op.type !== "pathPaymentStrictReceive") return;
    expect(op.destination).toBe(user);
    expect(op.sendAsset.isNative()).toBe(true);
    expect(op.destAsset.getIssuer()).toBe(STELLAR.usdcIssuer);
    expect(op.destAmount).toBe("25.0000000");
    expect(op.sendMax).toBe("300.0000000");
  });

  it("rejects empty amounts", () => {
    expect(() => xlmToUsdcOp({ account: user, usdcAmount: "0", maxXlm: "1" })).toThrow(/usdcAmount/);
    expect(() => xlmToUsdcOp({ account: user, usdcAmount: "1", maxXlm: "" })).toThrow(/maxXlm/);
  });
});
