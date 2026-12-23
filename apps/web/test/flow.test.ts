import { describe, expect, it } from "vitest";
import { LowUsdcError } from "../src/userError";
import type { TxSigner } from "@cashout/core/src/anchor";
import type { P2pStatus } from "@cashout/core/src/p2pClient";
import { planBridge, type BridgeFees } from "@cashout/core/src/bridgeFee";
import {
  HELD_SHORT,
  FUNDS_CHANGED,
  NOT_ARRIVED,
  payoutFrom,
  runCashOut,
  runP2p,
  toUnits6,
  type FlowDeps,
  type StageId,
  type Status,
} from "../src/services/flow";

const signer = (g: string): TxSigner => ({ publicKey: () => g, signTx: async () => undefined });
const READY: Status = {
  status: "pending_user_transfer_start",
  amount_in: "25.0000000",
  withdraw_anchor_account: "GANCHOR",
  withdraw_memo: "m1",
  withdraw_memo_type: "text",
};

function deps(statuses: (Status | Error)[], p2p: P2pStatus[] = [], fees: BridgeFees | null = null) {
  const calls: string[] = [];
  let i = 0;
  let j = 0;
  let clock = 1_000_000_000_000;
  const ledger = { held: 0, burned: 0n, arriveAt: Infinity, delayMs: 4_000 };
  const d: FlowDeps = {
    sourceWallet: async (chain) => (
      calls.push(`wallet:${chain}`),
      {
        burn: async (amount, to, plan) => (
          calls.push(`burn:${amount}:${to}${plan?.fast ? `:fast:${plan.maxFee}` : ""}`),
          (ledger.burned = amount - (plan?.maxFee ?? 0n)),
          "0xburn"
        ),
      }
    ),
    deviceSigner: async () => signer("GDEVICE"),
    stellarWallet: async () => signer("GFREIGHTER"),
    openAccount: async (s) => calls.push(`open:${s.publicKey()}`),
    startWithdrawal: async (q) => (
      calls.push(`start:${q.domain}:${q.signer.publicKey()}:${q.amount}:${q.currency}`),
      {
        id: "w1",
        url: "https://anchor.test/form",
        status: async () => {
          const s = statuses[Math.min(i++, statuses.length - 1)];
          if (s instanceof Error) throw s;
          return s;
        },
      }
    ),
    requestMint: async (q) => (
      calls.push(`mint:${q.source_domain}:${q.tx_hash}:${q.recipient}`),
      (ledger.arriveAt = clock + ledger.delayMs)
    ),
    usdcHeld: async () => ledger.held + (clock >= ledger.arriveAt ? Number(ledger.burned) / 1e6 : 0),
    bridgeFees: async () => fees,
    payAnchor: async (s, p) => (calls.push(`pay:${s.publicKey()}:${p.amount}:${p.memo}`), "abcdef123"),
    payFromWallet: async (s, p) => (calls.push(`wallet-pay:${s.publicKey()}:${p.amount}`), "fedcba321"),
    startP2p: async (q) => (
      calls.push(`p2p:${q.signer.publicKey()}:${q.amount}:${q.bankCode}`),
      {
        order: { id: "o1", contract: "CESCROW", lp: "GLP", amount: q.amount, payout_ref: "ab".repeat(32) },
        lock: async (h) => (
          calls.push(`lock:${h}`),
          { id: "o1", status: "pending_user_transfer_start", deadline: clock / 1000 + 3600 }
        ),
        status: async () => p2p[Math.min(j++, p2p.length - 1)],
      }
    ),
    escrow: async (s, policy, req) => (
      calls.push(`escrow:${s.publicKey()}:${req.fn}:${"order_id" in req ? req.order_id : req.amount}`),
      "lockhash"
    ),
    holdUsdc: async (s, amount) => calls.push(`hold:${s.publicKey()}:${amount}`),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  };
  return { d, calls, ledger };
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

  it("takes Circle's fast fee out of what the anchor is asked to pay out", async () => {
    const fees = { allowance: 1000, fast: { 6: 130 } };
    const plan = planBridge(fees, 6, 25_000_000n);
    const ready = { ...READY, amount_in: "24.9967500" };
    const { d, calls } = deps([ready, { status: "completed" }], [], fees);
    const notes: string[] = [];
    const on = {
      ...progress().on,
      note: (n: string) => notes.push(n),
      bridged: (f: boolean) => notes.push(`fast:${f}`),
    };
    await runCashOut({ ...base, chain: { id: "base", kind: "bridge" }, plan }, d, on);
    expect(calls).toContain("start:anchor.test:GDEVICE:24.996750:NGN");
    expect(calls).toContain("burn:25000000:GDEVICE:fast:3250");
    expect(notes).toEqual(expect.arrayContaining(["fast:true", "Moving your USDC, about 25 seconds"]));
  });

  it("falls back to a standard burn when Circle's fast fee went up", async () => {
    const plan = planBridge({ allowance: 1000, fast: { 6: 130 } }, 6, 25_000_000n);
    const ready = { ...READY, amount_in: "24.9967500" };
    const { d, calls } = deps([ready, { status: "completed" }], [], { allowance: 1000, fast: { 6: 500 } });
    const notes: string[] = [];
    const on = {
      ...progress().on,
      note: (n: string) => notes.push(n),
      bridged: (f: boolean) => notes.push(`fast:${f}`),
    };
    await runCashOut({ ...base, chain: { id: "base", kind: "bridge" }, plan }, d, on);
    expect(calls).toContain("burn:25000000:GDEVICE");
    expect(notes).toEqual(
      expect.arrayContaining(["fast:false", "Fast transfer is busy, so this takes about 20 minutes"]),
    );
  });

  it("pays straight from Varial for Stellar and links the form when no popup opened", async () => {
    const { d, calls } = deps([READY, { status: "completed" }]);
    const p = progress();
    await runCashOut({ ...base, chain: { id: "stellar", kind: "native" }, popup: null }, d, p.on);
    expect(p.opened).toEqual(["https://anchor.test/form"]);
    expect(p.stages).toEqual(["connect", "details", "pay", "payout"]);
    expect(calls).toEqual(["start:anchor.test:GFREIGHTER:25:NGN", "wallet-pay:GFREIGHTER:25.0000000"]);
  });

  it("pays only once the minted USDC shows on Stellar", async () => {
    const { d, calls, ledger } = deps([READY, { status: "completed" }]);
    ledger.delayMs = 9_000;
    const pay = d.payAnchor;
    d.payAnchor = async (s, p) => {
      expect(await d.usdcHeld(s.publicKey())).toBeGreaterThanOrEqual(Number(p.amount));
      return pay(s, p);
    };
    await runCashOut({ ...base, chain: { id: "solana", kind: "bridge" } }, d, progress().on);
    expect(calls.at(-1)).toBe("pay:GDEVICE:25.0000000:m1");
  });

  it("uses USDC already on the account instead of sending more", async () => {
    const { d, calls, ledger } = deps([READY, { status: "completed" }]);
    ledger.held = 25;
    let held = false;
    await runCashOut({ ...base, chain: { id: "solana", kind: "bridge" } }, d, {
      ...progress().on,
      held: () => (held = true),
    });
    expect(held).toBe(true);
    expect(calls.some((c) => c.startsWith("burn") || c.startsWith("mint"))).toBe(false);
    expect(calls.at(-1)).toBe("pay:GDEVICE:25.0000000:m1");
  });

  it("pays out waiting USDC with no wallet, account opening or bridge", async () => {
    const { d, calls, ledger } = deps([READY, { status: "completed" }]);
    ledger.held = 25;
    const p = progress();
    let held = false;
    await runCashOut({ ...base, chain: { id: "held", kind: "held" } }, d, { ...p.on, held: () => (held = true) });
    expect(held).toBe(true);
    expect(p.stages).toEqual(["details", "pay", "payout"]);
    expect(calls).toEqual(["start:anchor.test:GDEVICE:25:NGN", "pay:GDEVICE:25.0000000:m1"]);
  });

  it("stops before the payout form when the waiting USDC is short", async () => {
    const { d, calls, ledger } = deps([READY]);
    ledger.held = 24.5;
    await expect(runCashOut({ ...base, chain: { id: "held", kind: "held" } }, d, progress().on)).rejects.toThrow(
      HELD_SHORT,
    );
    expect(calls).toEqual([]);
  });

  it("stops before a burn the review did not show", async () => {
    const { d, calls, ledger } = deps([READY, { status: "completed" }]);
    ledger.held = 20;
    await expect(
      runCashOut({ ...base, chain: { id: "solana", kind: "bridge" }, expectBurn: 25_000_000n }, d, progress().on),
    ).rejects.toThrow(FUNDS_CHANGED);
    expect(calls.filter((c) => c.startsWith("burn"))).toEqual([]);
  });

  it("sends only what the account still needs, and checks the wallet for that much", async () => {
    const { d, calls, ledger } = deps([READY, { status: "completed" }]);
    ledger.held = 20;
    const from = d.sourceWallet;
    d.sourceWallet = async (chain) => ({
      ...(await from(chain)),
      shortfall: async (a) => (a > 5_000_000n ? "Add USDC" : null),
    });
    await runCashOut({ ...base, chain: { id: "solana", kind: "bridge" } }, d, progress().on);
    expect(calls.filter((c) => c.startsWith("burn"))).toEqual(["burn:5000000:GDEVICE"]);
    expect(calls.at(-1)).toBe("pay:GDEVICE:25.0000000:m1");
  });

  it("remembers a burn until its USDC arrives", async () => {
    const { d, ledger } = deps([READY, { status: "completed" }]);
    const log: string[] = [];
    d.burns = {
      save: (b) => log.push(`save:${b.chain}:${b.tx}:${b.account}`),
      load: () => undefined,
      clear: (tx) => log.push(`clear:${tx}:${ledger.arriveAt}`),
    };
    const mint = d.requestMint;
    d.requestMint = async (q) => (log.push("mint"), mint(q));
    await runCashOut({ ...base, chain: { id: "solana", kind: "bridge" } }, d, progress().on);
    expect(log[0]).toBe("save:solana:0xburn:GDEVICE");
    expect(log[1]).toBe("mint");
    expect(log[2]).toMatch(/^clear:0xburn:\d+$/);
  });

  it("stops without paying when the USDC never shows", async () => {
    const { d, calls, ledger } = deps([READY, { status: "completed" }]);
    ledger.delayMs = Infinity;
    await expect(runCashOut({ ...base, chain: { id: "solana", kind: "bridge" } }, d, progress().on)).rejects.toThrow(
      NOT_ARRIVED,
    );
    expect(calls.some((c) => c.startsWith("pay"))).toBe(false);
  });

  it("stops before any signing when the wallet holds too little", async () => {
    const { d, calls } = deps([READY]);
    const from = d.sourceWallet;
    d.sourceWallet = async (chain) => ({ ...(await from(chain)), shortfall: async () => "Add USDC" });
    await expect(runCashOut({ ...base, chain: { id: "solana", kind: "bridge" } }, d, progress().on)).rejects.toThrow(
      "Add USDC",
    );
    expect(calls).toEqual(["wallet:solana"]);

    const low = deps([READY]);
    const fromLow = low.d.sourceWallet;
    low.d.sourceWallet = async (chain) => ({
      ...(await fromLow(chain)),
      shortfall: async () => "This wallet holds 0 USDC on Solana devnet, less than the 25 USDC you chose.",
    });
    await expect(
      runCashOut({ ...base, chain: { id: "solana", kind: "bridge" } }, low.d, progress().on),
    ).rejects.toBeInstanceOf(LowUsdcError);

    const own = deps([READY]);
    own.d.stellarShortfall = async (_s, amount) => `short of ${amount}`;
    await expect(
      runCashOut({ ...base, chain: { id: "stellar", kind: "native" } }, own.d, progress().on),
    ).rejects.toThrow("short of 25");
    expect(own.calls).toEqual([]);
  });

  it("goes on when the balance cannot be read", async () => {
    const { d, calls } = deps([READY, { status: "completed" }]);
    d.stellarShortfall = async () => Promise.reject(new Error("horizon down"));
    await runCashOut({ ...base, chain: { id: "stellar", kind: "native" }, popup: null }, d, progress().on);
    expect(calls[0]).toBe("start:anchor.test:GFREIGHTER:25:NGN");
  });

  it("stops when the anchor reports an error", async () => {
    const { d } = deps([READY, { status: "error" }]);
    await expect(runCashOut({ ...base, chain: { id: "stellar", kind: "native" } }, d, progress().on)).rejects.toThrow(
      /didn't go through/,
    );
  });

  it("keeps waiting through a slow anchor, but stops when it refuses", async () => {
    const slow = Object.assign(new Error("transaction 504"), { status: 504 });
    const ok = deps([READY, slow, { status: "completed" }]);
    await runCashOut({ ...base, chain: { id: "stellar", kind: "native" } }, ok.d, progress().on);
    expect(ok.calls).toContain("wallet-pay:GFREIGHTER:25.0000000");
    const refused = Object.assign(new Error("transaction 404"), { status: 404 });
    const no = deps([READY, refused]);
    await expect(
      runCashOut({ ...base, chain: { id: "stellar", kind: "native" } }, no.d, progress().on),
    ).rejects.toThrow("transaction 404");
  });

  it("reads amounts and payment details from the anchor", () => {
    expect(toUnits6("25.0000000")).toBe(25_000_000n);
    expect(toUnits6("1.5")).toBe(1_500_000n);
    expect(() => toUnits6("1.1234567")).toThrow();
    expect(() => payoutFrom({ status: "pending_user_transfer_start" })).toThrow(/where to send/);
    expect(payoutFrom(READY)).toEqual({ destination: "GANCHOR", amount: "25.0000000", memo: "m1", memoType: "text" });
  });
});

describe("P2P cash-out", () => {
  const paid: P2pStatus = { id: "o1", status: "completed", order_id: "7", chain_state: "Paid" };
  const confirm = (calls: string[]) => async () => {
    calls.push("confirmed");
  };

  it("locks, waits for the provider, and releases after the user confirms", async () => {
    const { d, calls } = deps([], [{ id: "o1", status: "pending_anchor" }, paid, { ...paid, chain_state: "Released" }]);
    const p = progress();
    const final = await runP2p({ ...base, chain: { id: "stellar", kind: "native" }, bankCode: "057" }, d, {
      ...p.on,
      confirmArrival: confirm(calls),
    });
    expect(final.chain_state).toBe("Released");
    expect(p.stages).toEqual(["connect", "details", "lock", "payout", "confirm"]);
    expect(calls).toEqual([
      "p2p:GFREIGHTER:25:057",
      "hold:GFREIGHTER:25",
      "escrow:GFREIGHTER:open:25",
      "lock:lockhash",
      "confirmed",
      "escrow:GFREIGHTER:release:7",
    ]);
  });

  it("bridges to the device key before it locks", async () => {
    const { d, calls } = deps([], [paid, { ...paid, chain_state: "Released" }]);
    await runP2p({ ...base, chain: { id: "base", kind: "bridge" } }, d, {
      ...progress().on,
      confirmArrival: confirm(calls),
    });
    expect(calls.slice(0, 5)).toEqual([
      "wallet:base",
      "open:GDEVICE",
      "p2p:GDEVICE:25:undefined",
      "burn:25000000:GDEVICE",
      "mint:6:0xburn:GDEVICE",
    ]);
  });

  it("locks waiting USDC from the device key without swapping", async () => {
    const { d, calls, ledger } = deps([], [paid, { ...paid, chain_state: "Released" }]);
    ledger.held = 25;
    await runP2p({ ...base, chain: { id: "held", kind: "held" } }, d, {
      ...progress().on,
      confirmArrival: confirm(calls),
    });
    expect(calls.slice(0, 2)).toEqual(["p2p:GDEVICE:25:undefined", "escrow:GDEVICE:open:25"]);
  });

  it("refunds when the provider misses the deadline", async () => {
    const { d, calls } = deps([], [{ id: "o1", status: "pending_anchor", order_id: "7", chain_state: "Locked" }]);
    await expect(
      runP2p({ ...base, chain: { id: "stellar", kind: "native" } }, d, {
        ...progress().on,
        confirmArrival: confirm(calls),
      }),
    ).rejects.toThrow(/did not pay in time/);
    expect(calls).toContain("escrow:GFREIGHTER:refund:7");
    expect(calls).not.toContain("confirmed");
  });
});
