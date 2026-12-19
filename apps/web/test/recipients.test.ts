import { describe, expect, it } from "vitest";
import { last4, recipientVault } from "../src/services/recipients";

function memory() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}
function keyHolder() {
  let k: CryptoKey | undefined;
  return { get: async () => k, set: async (v: CryptoKey) => void (k = v) };
}

describe("saved accounts", () => {
  it("stores the list encrypted, so no account number is readable in storage", async () => {
    const store = memory();
    const v = recipientVault(keyHolder(), store);
    await v.add({ routeId: "ngn-bank", account: "1000000001" });
    const raw = [...store.m.values()].join("");
    expect(raw).not.toContain("1000000001");
    expect(raw).not.toContain("ngn-bank");
    expect((await v.load()).map((r) => r.account)).toEqual(["1000000001"]);
  });

  it("shows only the last four digits", () => {
    expect(last4("1000000001")).toBe("••0001");
    expect(last4("024 123 4567")).toBe("••4567");
  });

  it("keeps the newest first, once each, five at most, and removes on request", async () => {
    const v = recipientVault(keyHolder(), memory());
    for (let i = 0; i < 6; i++) await v.add({ routeId: "ngn-bank", account: `100000000${i}` });
    let list = await v.add({ routeId: "ngn-bank", account: "1000000003" });
    expect(list.map((r) => r.account)).toEqual(["1000000003", "1000000005", "1000000004", "1000000002", "1000000001"]);
    list = await v.remove(list[0].id);
    expect(list.map((r) => r.account)).not.toContain("1000000003");
    expect(await v.load()).toHaveLength(4);
  });

  it("starts empty when the stored list was changed or its key is gone", async () => {
    const store = memory();
    await recipientVault(keyHolder(), store).add({ routeId: "ngn-bank", account: "1000000001" });
    expect(await recipientVault(keyHolder(), store).load()).toEqual([]);
    expect(store.m.size).toBe(0);
  });
});
