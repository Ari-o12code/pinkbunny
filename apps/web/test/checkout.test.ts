import { describe, expect, it } from "vitest";
import { checkoutStages, runCheckout, type CheckoutDeps } from "../src/services/checkout";
import type { TxSigner } from "@cashout/core/src/anchor";

const MERCHANT = "GD7SNYA5ILTP3GGGQ5JPBGHZBEVMRYQ5IB7O7LGYZCSO7AK7AYHYPVD6";
const signer = { publicKey: () => "GUSER" } as unknown as TxSigner;

function fakeDeps(accepts = true) {
  const calls: string[] = [];
  const deps: CheckoutDeps = {
    sourceWallet: async (chain) => {
      calls.push(`wallet ${chain}`);
      return {
        burn: async (amount, to) => {
          calls.push(`burn ${amount} ${to}`);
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
