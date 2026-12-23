import { describe, expect, it } from "vitest";
import { SERVER_MIN } from "@cashout/core/src/limits";
import { TEST_ACCOUNT, amountError, defaultAmount, heldAmountError, heldPayout, parseUsdc } from "../src/validate";
import { ROUTES } from "../src/routes";
import { anotherSend, heldForm } from "../src/services/heldForm";
import { waitingAfter } from "../src/services/waiting";
import { fundingFor } from "../src/services/flow";
import type { LastSend } from "../src/services/lastSend";

describe("paying out waiting USDC", () => {
  it("pays 0.9999 USDC in full on every currency but naira", () => {
    expect(amountError("0.999900", "TRY")).toBe("The minimum is 1 USDC");
    for (const c of ["TRY", "GHS", "USD"]) {
      expect(heldAmountError("0.999900", c, 0.9999)).toBeNull();
      expect(heldPayout(0.9999, c)).toBe(999_900n);
    }
  });

  it("pays the smallest balance the servers take", () => {
    expect(heldAmountError(String(SERVER_MIN), "TRY", SERVER_MIN)).toBeNull();
    expect(heldAmountError(String(SERVER_MIN), "NGN", SERVER_MIN)).toBeNull();
  });

  it("names the next step when a balance is too small to pay", () => {
    expect(heldAmountError("0.01", "TRY", 0.01)).toMatch(/Send from a wallet to add to your waiting USDC/);
  });

  it("gives a naira balance over the limit a way out", () => {
    expect(heldPayout(0.9999, "NGN")).toBe(parseUsdc("0.1"));
    expect(heldAmountError("0.1", "NGN", 0.9999)).toBeNull();
    expect(heldAmountError("0.999900", "NGN", 0.9999)).toMatch(/Pay 0.1 now and the rest stays waiting/);
  });

  it("never pays more than is waiting", () => {
    expect(heldAmountError("1", "TRY", 0.9999)).toBe("You have 0.9999 USDC waiting");
  });
});

describe("finishing a waiting payout", () => {
  const ngn = ROUTES.find((r) => r.id === "ngn-bank")!;
  const last = (routeId: string, account: string): LastSend => ({ chain: "ethereum", routeId, account, at: 0 });

  it("picks the bank and account of the last send, and goes straight to review", () => {
    const f = heldForm(0.9999, last("try-bank", TEST_ACCOUNT.TRY.account), ngn);
    expect(f).toMatchObject({
      routeId: "try-bank",
      amount: "0.999900",
      account: TEST_ACCOUNT.TRY.account,
      review: true,
    });
  });

  it("names the chain the USDC came from, so a wallet send opens on it", () => {
    expect(heldForm(0.9999, last("try-bank", TEST_ACCOUNT.TRY.account), ngn).chainId).toBe("ethereum");
    expect(heldForm(0.9999, undefined, ngn).chainId).toBeUndefined();
  });

  it("pays a naira balance over the limit 0.1 at a time", () => {
    const f = heldForm(0.9999, last("ngn-bank", TEST_ACCOUNT.NGN.account), ngn);
    expect(f).toMatchObject({ routeId: "ngn-bank", amount: "0.100000", review: true });
  });

  it("stays on the form when the balance is too small to pay", () => {
    expect(heldForm(0.01, last("try-bank", TEST_ACCOUNT.TRY.account), ngn).review).toBe(false);
  });
});

describe("waiting USDC on a wallet send", () => {
  const u = (x: number) => BigInt(Math.round(x * 1e6));
  const fee = u(0.0001);

  it("pays from the waiting USDC alone when it covers the amount, with no Circle fee", () => {
    expect(fundingFor(u(0.9999), u(0.1), fee)).toEqual({ use: u(0.1), burn: 0n });
  });

  it("burns nothing for a balance just under the amount, and pays what is there", () => {
    expect(fundingFor(u(0.09995), u(0.1), fee)).toEqual({ use: u(0.09995), burn: 0n });
  });

  it("says how much comes from each when the balance covers part", () => {
    const f = fundingFor(u(0.5), u(1), fee);
    expect(f.burn).toBe(u(0.4999) + fee);
    expect(f.use).toBe(u(0.5));
  });

  it("burns the whole amount when nothing waits", () => {
    expect(fundingFor(0n, u(1), fee)).toEqual({ use: 0n, burn: u(1) });
  });
});

describe("sending another after a payout", () => {
  it("opens a wallet send, not the finished waiting payout", () => {
    expect(anotherSend(true, "0.899900", "TRY")).toEqual({ fromHeld: false, amount: defaultAmount("TRY") });
  });

  it("keeps the amount of a wallet send", () => {
    expect(anotherSend(false, "3", "TRY")).toEqual({ fromHeld: false, amount: "3" });
  });

  it("reads again until the spent USDC is gone", async () => {
    const reads = [0.8999, 0.8999, 0];
    let naps = 0;
    const left = await waitingAfter(
      0.8999,
      0.8999,
      async () => reads.shift()!,
      async () => void naps++,
    );
    expect(left).toBe(0);
    expect(naps).toBe(2);
  });

  it("reads once when nothing waiting was spent", async () => {
    let n = 0;
    const left = await waitingAfter(
      0.5,
      0,
      async () => (n++, 0.5),
      async () => {},
    );
    expect([left, n]).toEqual([0.5, 1]);
  });

  it("gives up after a few reads", async () => {
    let n = 0;
    const left = await waitingAfter(
      0.5,
      0.5,
      async () => (n++, 0.5),
      async () => {},
    );
    expect([left, n]).toEqual([0.5, 6]);
  });
});
