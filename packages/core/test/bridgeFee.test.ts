import { describe, expect, it } from "vitest";
import {
  DOMAIN,
  FINALITY_FAST,
  STANDARD_PLAN,
  confirmPlan,
  fastFeeUnits,
  fetchBridgeFees,
  grossForNet,
  planBridge,
} from "../src/index.js";

const fees = { allowance: 1000, fast: { [DOMAIN.baseSepolia]: 130, [DOMAIN.ethereumSepolia]: 100 } };

describe("bridge fee", () => {
  it("rounds the fast fee up", () => {
    expect(fastFeeUnits(1_000_000n, 130)).toBe(130n);
    expect(fastFeeUnits(25_000_000n, 130)).toBe(3250n);
    expect(fastFeeUnits(1n, 100)).toBe(1n);
  });

  it("plans fast only with a quoted fee and enough allowance", () => {
    expect(planBridge(fees, DOMAIN.baseSepolia, 25_000_000n)).toEqual({
      fast: true,
      maxFee: 3250n,
      finality: FINALITY_FAST,
    });
    expect(planBridge(fees, DOMAIN.solana, 25_000_000n)).toBe(STANDARD_PLAN);
    expect(planBridge({ ...fees, allowance: 10 }, DOMAIN.baseSepolia, 25_000_000n)).toBe(STANDARD_PLAN);
    expect(planBridge(null, DOMAIN.baseSepolia, 25_000_000n)).toBe(STANDARD_PLAN);
  });

  it("grosses up so the recipient gets the full net amount", () => {
    for (const net of [1n, 999_999n, 2_000_000n, 25_000_000n]) {
      const gross = grossForNet(net, 130);
      expect(gross - fastFeeUnits(gross, 130)).toBeGreaterThanOrEqual(net);
      expect(gross - 1n - fastFeeUnits(gross - 1n, 130)).toBeLessThan(net);
    }
  });

  it("falls back to standard when Circle asks more than planned", () => {
    const planned = planBridge(fees, DOMAIN.baseSepolia, 25_000_000n);
    expect(confirmPlan(planned, planned)).toBe(planned);
    const dearer = planBridge({ ...fees, fast: { [DOMAIN.baseSepolia]: 200 } }, DOMAIN.baseSepolia, 25_000_000n);
    expect(confirmPlan(planned, dearer)).toBe(STANDARD_PLAN);
    expect(confirmPlan(planned, STANDARD_PLAN)).toBe(STANDARD_PLAN);
  });

  it("reads Circle's fee and allowance responses", async () => {
    const body: Record<string, unknown> = {
      "/v2/fastBurn/USDC/allowance": { allowance: 5000.5 },
      "/v2/burn/USDC/fees/5/27": [{ finalityThreshold: 1000, minimumFee: 1 }],
      "/v2/burn/USDC/fees/6/27": [
        { finalityThreshold: 1000, minimumFee: 1.3 },
        { finalityThreshold: 2000, minimumFee: 0 },
      ],
      "/v2/burn/USDC/fees/0/27": [{ finalityThreshold: 2000, minimumFee: 0 }],
    };
    const f = (async (url: string) =>
      new Response(JSON.stringify(body[new URL(url).pathname]))) as unknown as typeof fetch;
    expect(await fetchBridgeFees(f, "https://iris.test")).toEqual({ allowance: 5000.5, fast: { 5: 100, 6: 130 } });
  });
});
