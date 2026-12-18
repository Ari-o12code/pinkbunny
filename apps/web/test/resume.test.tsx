import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Keypair } from "@stellar/stellar-sdk";
import { burnFor, resumeBurn } from "../src/services/flow";
import { localBurnStore, BURN_TTL_MS, type PendingBurn } from "../src/services/pendingBurn";
import { deviceSigner, type KeyStore } from "../src/services/deviceKey";
import { waitingUsdc } from "../src/services/waiting";
import { Waiting } from "../src/CashOut";

const account = Keypair.random().publicKey();
const NOW = 1_800_000_000_000;
const burn: PendingBurn = { chain: "solana", tx: "5".repeat(64), account, at: NOW - 60_000 };

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const keys = (): KeyStore & { sets: number } => {
  let pair: CryptoKeyPair | undefined;
  const s = {
    sets: 0,
    get: async () => pair,
    set: async (p: CryptoKeyPair) => {
      s.sets++;
      pair = p;
    },
  };
  return s;
};

describe("what to burn", () => {
  const u = (x: number) => BigInt(Math.round(x * 1e6));
  it("sends nothing when the account already holds enough", () => {
    expect(burnFor(u(25), u(25), u(0.1))).toBe(0n);
  });
  it("sends only the gap, plus the fee", () => {
    expect(burnFor(u(20), u(25), u(0.1))).toBe(u(5.1));
  });
  it("sends at least the relayer's minimum", () => {
    expect(burnFor(u(24.99), u(25), 0n)).toBe(u(0.04));
  });
  it("never sends more than the amount itself when that is under the minimum", () => {
    expect(burnFor(0n, u(0.03), 0n)).toBe(u(0.03));
  });
});

describe("pending burn", () => {
  it("keeps a burn until it is cleared", () => {
    const s = memoryStorage();
    const store = localBurnStore(s, () => NOW);
    store.save(burn);
    expect(store.load()).toEqual(burn);
    store.clear("other");
    expect(store.load()).toEqual(burn);
    store.clear(burn.tx);
    expect(store.load()).toBeUndefined();
  });

  it("drops old, odd or broken entries", () => {
    for (const bad of [
      JSON.stringify({ ...burn, at: NOW - BURN_TTL_MS - 1 }),
      JSON.stringify({ ...burn, chain: "dogechain" }),
      JSON.stringify({ ...burn, account: "not-an-account" }),
      JSON.stringify({ ...burn, tx: "javascript:alert(1)" }),
      "{not json",
    ]) {
      const s = memoryStorage();
      s.m.set("pinkbunny:burn", bad);
      expect(localBurnStore(s, () => NOW).load()).toBeUndefined();
      expect(s.m.size).toBe(0);
    }
  });

  it("works with storage blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const store = localBurnStore(blocked, () => NOW);
    expect(() => store.save(burn)).not.toThrow();
    expect(store.load()).toBeUndefined();
    expect(localBurnStore(undefined).load()).toBeUndefined();
  });
});

describe("resume", () => {
  it("asks for the mint of a saved burn once, then forgets it", async () => {
    const store = localBurnStore(memoryStorage(), () => NOW);
    store.save(burn);
    const asked: string[] = [];
    const deps = { burns: store, requestMint: async (q: { tx_hash: string }) => void asked.push(q.tx_hash) };
    expect(await resumeBurn(deps)).toBe(account);
    expect(await resumeBurn(deps)).toBeUndefined();
    expect(asked).toEqual([burn.tx]);
  });

  it("keeps the burn when the mint request fails, so the next visit tries again", async () => {
    const store = localBurnStore(memoryStorage(), () => NOW);
    store.save(burn);
    await expect(resumeBurn({ burns: store, requestMint: () => Promise.reject(new Error("down")) })).rejects.toThrow();
    expect(store.load()).toEqual(burn);
  });
});

describe("waiting USDC", () => {
  it("reads nothing and makes no key on a device that never cashed out", async () => {
    const k = keys();
    const held = await waitingUsdc(undefined, {
      burns: localBurnStore(memoryStorage(), () => NOW),
      requestMint: async () => undefined,
      usdcHeld: async () => 5,
      sleep: async () => undefined,
      keys: k,
    });
    expect(held).toBe(0);
    expect(k.sets).toBe(0);
  });

  it("finishes a saved burn, then waits for its USDC to show", async () => {
    const k = keys();
    const me = (await deviceSigner(k)).publicKey();
    const store = localBurnStore(memoryStorage(), () => NOW);
    store.save({ ...burn, account: me });
    let minted = false;
    let reads = 0;
    let resumed = false;
    const held = await waitingUsdc(() => (resumed = true), {
      burns: store,
      requestMint: async () => void (minted = true),
      usdcHeld: async () => (++reads > 2 && minted ? 0.5 : 0),
      sleep: async () => undefined,
      keys: k,
    });
    expect(resumed).toBe(true);
    expect(held).toBe(0.5);
    expect(store.load()).toBeUndefined();
  });
});

describe("waiting banner", () => {
  it("shows waiting USDC, rounded down, and nothing when there is none", () => {
    expect(renderToStaticMarkup(<Waiting held={0.123456} />)).toContain("0.1234 USDC from an earlier send");
    expect(renderToStaticMarkup(<Waiting held="resuming" />)).toContain("Finishing your last transfer");
    expect(renderToStaticMarkup(<Waiting held={0} />)).toBe("");
  });

  it("says which send the USDC came from and offers to finish the payout", () => {
    const html = renderToStaticMarkup(<Waiting held={0.09999} from="Ethereum" onFinish={() => undefined} />);
    expect(html).toContain("0.0999 USDC from your Ethereum send reached Stellar, but the payout didn&#x27;t finish");
    expect(html).toContain("Finish the payout");
    expect(renderToStaticMarkup(<Waiting held={0.5} />)).not.toContain("<button");
  });
});
