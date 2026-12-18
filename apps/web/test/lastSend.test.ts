import { describe, expect, it } from "vitest";
import { lastSendStore } from "../src/services/lastSend";

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
};

describe("last send", () => {
  it("keeps the last cash-out from another chain until cleared or a week old", () => {
    const s = memory();
    let t = 1_000;
    const store = lastSendStore(s, () => t);
    store.save({ chain: "ethereum", routeId: "ngn-bank", account: "0000000000" });
    expect(store.load()).toMatchObject({ chain: "ethereum", routeId: "ngn-bank", account: "0000000000" });
    t += 8 * 24 * 3600_000;
    expect(store.load()).toBeUndefined();
    t = 1_000;
    store.clear();
    expect(store.load()).toBeUndefined();
  });

  it("ignores a record it did not write", () => {
    const s = memory();
    const store = lastSendStore(s, () => 0);
    s.setItem("pinkbunny:last", JSON.stringify({ chain: "stellar", routeId: "ngn-bank", account: "1", at: 0 }));
    expect(store.load()).toBeUndefined();
    s.setItem("pinkbunny:last", JSON.stringify({ chain: "base", routeId: "<x>", account: "1", at: 0 }));
    expect(store.load()).toBeUndefined();
    s.setItem("pinkbunny:last", "{");
    expect(store.load()).toBeUndefined();
  });
});
