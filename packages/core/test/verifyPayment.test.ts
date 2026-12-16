import { describe, expect, it } from "vitest";
import { STELLAR } from "../src/constants";
import { verifyStellarPayment } from "../src/verifyPayment";

const M = "GD7SNYA5ILTP3GGGQ5JPBGHZBEVMRYQ5IB7O7LGYZCSO7AK7AYHYPVD6";
const H = "c".repeat(64);
const usdc = { asset_code: "USDC", asset_issuer: STELLAR.usdcIssuer };

function horizon(tx: object | null, ops: object[]) {
  return (async (url: string) => {
    if (tx === null) return new Response("{}", { status: 404 });
    const body = url.includes("/operations") ? { _embedded: { records: ops } } : tx;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
}
const ok = { successful: true, memo_type: "text", memo: "order-1" };

describe("verifyStellarPayment", () => {
  it("accepts an exact USDC payment with the memo", async () => {
    const f = horizon(ok, [{ type: "path_payment_strict_receive", to: M, amount: "2.0000000", ...usdc }]);
    expect(await verifyStellarPayment(H, { to: M, amount: "2", memo: "order-1" }, "h", f)).toEqual([]);
  });

  it("rejects a short payment, a wrong asset, a wrong memo and another recipient", async () => {
    const f = horizon({ ...ok, memo: "order-2" }, [
      { type: "payment", to: M, amount: "1.5", ...usdc },
      { type: "payment", to: M, amount: "0.5", asset_code: "USDC", asset_issuer: "GFAKE" },
      { type: "payment", to: "GOTHER", amount: "0.5", ...usdc },
    ]);
    const p = await verifyStellarPayment(H, { to: M, amount: "2", memo: "order-1" }, "h", f);
    expect(p).toEqual(["memo differs", "paid 15000000 of 20000000 in 7-decimal USDC units"]);
  });

  it("reports a missing or failed transaction", async () => {
    expect(await verifyStellarPayment(H, { to: M, amount: "2" }, "h", horizon(null, []))).toEqual([
      "transaction not found",
    ]);
    const failed = horizon({ ...ok, successful: false }, []);
    expect((await verifyStellarPayment(H, { to: M, amount: "2" }, "h", failed))[0]).toBe("transaction failed");
    expect(await verifyStellarPayment("0xabc", { to: M, amount: "2" })).toEqual(["not a transaction hash"]);
  });

  it("accepts a bridged payment the forwarder passed on to the merchant", async () => {
    const minted = { type: "mint", to: STELLAR.cctpForwarder, amount: "2.0000000", ...usdc };
    const sent = { type: "transfer", from: STELLAR.cctpForwarder, to: M, amount: "2.0000000", ...usdc };
    const f = horizon({ successful: true, memo_type: "none" }, [
      { type: "invoke_host_function", asset_balance_changes: [minted, sent] },
    ]);
    expect(await verifyStellarPayment(H, { to: M, amount: "2" }, "h", f)).toEqual([]);
  });

  it("ignores transfers that did not come from the forwarder", async () => {
    const f = horizon({ successful: true, memo_type: "none" }, [
      {
        type: "invoke_host_function",
        asset_balance_changes: [
          { type: "transfer", from: "COTHER", to: M, amount: "2.0000000", ...usdc },
          { type: "mint", to: M, amount: "2.0000000", ...usdc },
        ],
      },
    ]);
    expect(await verifyStellarPayment(H, { to: M, amount: "2" }, "h", f)).toEqual([
      "paid 0 of 20000000 in 7-decimal USDC units",
    ]);
  });
});
