import { describe, expect, it } from "vitest";
import type { TxSigner } from "@cashout/core/src/anchor";
import { payoutFrom, runCashOut, toUnits6, type FlowDeps, type StageId, type Status } from "../src/services/flow";

const signer = (g: string): TxSigner => ({ publicKey: () => g, signTx: async () => undefined });
const READY: Status = {
  status: "pending_user_transfer_start",
  amount_in: "25.0000000",
  withdraw_anchor_account: "GANCHOR",
  withdraw_memo: "m1",
  withdraw_memo_type: "text",
};

function deps(statuses: Status[]) {
  const calls: string[] = [];
  let i = 0;
  const d: FlowDeps = {
    sourceWallet: async (chain) => (
      calls.push(`wallet:${chain}`),
      { burn: async (amount, to) => (calls.push(`burn:${amount}:${to}`), "0xburn") }
    ),
    deviceSigner: async () => signer("GDEVICE"),
    stellarWallet: async () => signer("GFREIGHTER"),
    openAccount: async (s) => calls.push(`open:${s.publicKey()}`),
    startWithdrawal: async (q) => (
      calls.push(`start:${q.domain}:${q.signer.publicKey()}:${q.amount}:${q.currency}`),
      { id: "w1", url: "https://anchor.test/form", status: async () => statuses[Math.min(i++, statuses.length - 1)] }
    ),
    requestMint: async (q) => calls.push(`mint:${q.source_domain}:${q.tx_hash}:${q.recipient}`),
    payAnchor: async (s, p) => (calls.push(`pay:${s.publicKey()}:${p.amount}:${p.memo}`), "abcdef123"),
    payFromWallet: async (s, p) => (calls.push(`wallet-pay:${s.publicKey()}:${p.amount}`), "fedcba321"),
    sleep: async () => undefined,
  };
  return { d, calls };
}

const progress = () => {
  const stages: StageId[] = [];
  const opened: string[] = [];
  return {
    stages,
    opened,
    on: { stage: (s: StageId) => stages.push(s), note: () => undefined, detailsUrl: (u: string) => opened.push(u) },
  };
};
const base = { anchor: "anchor.test", amount: "25", currency: "NGN", account: "0123456789", mobile: false };

describe("cash-out flow", () => {
  it("bridges from Solana with the device key and pays the anchor", async () => {
    const { d, calls } = deps([{ status: "incomplete" }, READY, { status: "pending_anchor" }, { status: "completed" }]);
    const p = progress();
    const popup = { location: { href: "" }, close: () => calls.push("closed") };
    const final = await runCashOut({ ...base, chain: { id: "solana", kind: "bridge" }, popup }, d, p.on);
    expect(final.status).toBe("completed");
    expect(popup.location.href).toBe("https://anchor.test/form");
    expect(p.stages).toEqual(["connect", "account", "details", "send", "bridge", "pay", "payout"]);
    expect(calls).toEqual([
      "wallet:solana",
      "open:GDEVICE",
      "start:anchor.test:GDEVICE:25:NGN",
      "closed",
      "burn:25000000:GDEVICE",
      "mint:5:0xburn:GDEVICE",
      "pay:GDEVICE:25.0000000:m1",
    ]);
  });

  it("pays straight from Freighter for Stellar and links the form when no popup opened", async () => {
    const { d, calls } = deps([READY, { status: "completed" }]);
    const p = progress();
    await runCashOut({ ...base, chain: { id: "stellar", kind: "native" }, popup: null }, d, p.on);
    expect(p.opened).toEqual(["https://anchor.test/form"]);
    expect(p.stages).toEqual(["connect", "details", "pay", "payout"]);
    expect(calls).toEqual(["start:anchor.test:GFREIGHTER:25:NGN", "wallet-pay:GFREIGHTER:25.0000000"]);
  });

  it("stops when the anchor reports an error", async () => {
    const { d } = deps([READY, { status: "error" }]);
    await expect(runCashOut({ ...base, chain: { id: "stellar", kind: "native" } }, d, progress().on)).rejects.toThrow(
      /stopped the withdrawal/,
    );
  });

  it("reads amounts and payment details from the anchor", () => {
    expect(toUnits6("25.0000000")).toBe(25_000_000n);
    expect(toUnits6("1.5")).toBe(1_500_000n);
    expect(() => toUnits6("1.1234567")).toThrow();
    expect(() => payoutFrom({ status: "pending_user_transfer_start" })).toThrow(/where to send/);
    expect(payoutFrom(READY)).toEqual({ destination: "GANCHOR", amount: "25.0000000", memo: "m1", memoType: "text" });
  });
});
