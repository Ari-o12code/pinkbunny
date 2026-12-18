import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, TransactionBuilder, rpc, xdr, Account, Networks, Operation } from "@stellar/stellar-sdk";
import { StaleSequenceError } from "../src/app.js";
import { networkDeps } from "../src/deps.js";

const deps = () => networkDeps({ RELAYER_SPONSOR_SECRET: Keypair.random().secret() }, () => "c");
const tx = () =>
  new TransactionBuilder(new Account(Keypair.random().publicKey(), "1"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.bumpSequence({ bumpTo: "2" }))
    .setTimeout(30)
    .build();
const result = (code: "txBadSeq" | "txFailed") =>
  new xdr.TransactionResult({
    feeCharged: xdr.Int64.fromString("100"),
    result: xdr.TransactionResultResult[code]([]),
    ext: xdr.TransactionResultExt.v0(),
  });

afterEach(() => vi.restoreAllMocks());

describe("sending an invoke", () => {
  it("names a taken sponsor sequence so the caller can build again", async () => {
    // The raw answer goes through the SDK's own parser, as in production.
    const send = vi.spyOn(
      rpc.Server.prototype as unknown as { _sendTransaction: () => Promise<unknown> },
      "_sendTransaction",
    );
    send.mockResolvedValueOnce({ status: "TRY_AGAIN_LATER", hash: "h" });
    await expect(deps().sendInvoke(tx())).rejects.toBeInstanceOf(StaleSequenceError);
    send.mockResolvedValueOnce({ status: "ERROR", hash: "h", errorResultXdr: result("txBadSeq").toXDR("base64") });
    await expect(deps().sendInvoke(tx())).rejects.toBeInstanceOf(StaleSequenceError);
    send.mockResolvedValueOnce({ status: "ERROR", hash: "h", errorResultXdr: result("txFailed").toXDR("base64") });
    const other = await deps()
      .sendInvoke(tx())
      .catch((e: unknown) => e);
    expect(other).not.toBeInstanceOf(StaleSequenceError);
    expect(String(other)).toContain("invoke rejected");
  });
});
