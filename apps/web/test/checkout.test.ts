import { describe, expect, it } from "vitest";
import { checkoutBurn, checkoutStages, runCheckout, type CheckoutDeps } from "../src/services/checkout";
import type { BridgeFees } from "@cashout/core/src/bridgeFee";
import type { TxSigner } from "@cashout/core/src/anchor";

const MERCHANT = "GD7SNYA5ILTP3GGGQ5JPBGHZBEVMRYQ5IB7O7LGYZCSO7AK7AYHYPVD6";
const signer = { publicKey: () => "GUSER" } as unknown as TxSigner;

function fakeDeps(accepts = true, fees: BridgeFees | null = null) {
  const calls: string[] = [];
  const deps: CheckoutDeps = {
    sourceWallet: async (chain) => {
      calls.push(`wallet ${chain}`);
      return {
        burn: async (amount, to, plan) => {
          calls.push(`burn ${amount} ${to}${plan?.fast ? ` fast ${plan.maxFee}` : ""}`);
          return "0xburn";
        },
      };
    },
    stellarWallet: async () => signer,
    requestMint: async (q) => {
      calls.push(`mint ${q.source_domain} ${q.recipient}`);
      return { hash: "a".repeat(64), amount: "4990000" };
    },
    payFromWallet: async (_s, p) => {
      calls.push(`pay ${p.destination} ${p.amount} ${p.memo}`);
      return "b".repeat(64);
    },
    bridgeFees: async () => fees,
    acceptsUsdc: async () => accepts,
  };
  return { deps, calls };
}
const on = (stages: string[]) => ({ stage: (s: string) => stages.push(s), note: () => undefined });

describe("checkout", () => {
  it("bridges straight to the merchant and reports what arrived", async () => {
    const { deps, calls } = fakeDeps();
    const stages: string[] = [];
    const r = await runCheckout(
      { chain: { id: "base", kind: "bridge" }, merchant: MERCHANT, amount: "5", reference: "order-1" },
      deps,
      on(stages),
    );
    expect(stages).toEqual(checkoutStages("bridge"));
    expect(calls).toEqual(["wallet base", `burn 5000000 ${MERCHANT}`, `mint 6 ${MERCHANT}`]);
    expect(r).toEqual({ hash: "a".repeat(64), received: "4.990000" });
  });

  it("says so plainly when this burn was minted before", async () => {
    const { deps } = fakeDeps();
    deps.requestMint = async () => null;
    await expect(
      runCheckout(
        { chain: { id: "base", kind: "bridge" }, merchant: MERCHANT, amount: "5", reference: "order-1" },
        deps,
        on([]),
      ),
    ).rejects.toThrow("This payment was already sent.");
  });

  it("adds Circle's fast fee so the merchant still gets the full price", async () => {
    const { deps, calls } = fakeDeps(true, { allowance: 1000, fast: { 6: 130 } });
    await runCheckout(
      { chain: { id: "base", kind: "bridge" }, merchant: MERCHANT, amount: "5", reference: "order-1" },
      deps,
      on([]),
    );
    expect(calls[1]).toBe(`burn 5000651 ${MERCHANT} fast 651`);
    expect(checkoutBurn(null, "base", 5_000_000n).gross).toBe(5_000_000n);
  });

  it("pays from a Stellar wallet with the reference as memo", async () => {
    const { deps, calls } = fakeDeps();
    const stages: string[] = [];
    const r = await runCheckout(
      { chain: { id: "stellar", kind: "native" }, merchant: MERCHANT, amount: "5", reference: "order-1" },
      deps,
      on(stages),
    );
    expect(stages).toEqual(["connect", "pay"]);
    expect(calls).toEqual([`pay ${MERCHANT} 5 order-1`]);
    expect(r.received).toBe("5");
  });

  it("stops before any wallet when the merchant cannot hold USDC", async () => {
    const { deps, calls } = fakeDeps(false);
    await expect(
      runCheckout(
        { chain: { id: "solana", kind: "bridge" }, merchant: MERCHANT, amount: "5", reference: "x" },
        deps,
        on([]),
      ),
    ).rejects.toThrow(/can't receive USDC/);
    expect(calls).toEqual([]);
  });
});
