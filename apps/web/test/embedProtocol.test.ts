import { describe, expect, it } from "vitest";
import { isWidgetEvent, readWidgetParams, safeOrigin, widgetUrl } from "../src/embedProtocol";

const ROUTES = ["ngn-bank", "ngn-p2p"];
const CHAINS = ["solana", "stellar"];

describe("embed protocol", () => {
  it("accepts only bare https or local origins", () => {
    expect(safeOrigin("https://shop.example")).toBe("https://shop.example");
    expect(safeOrigin("http://localhost:5173")).toBe("http://localhost:5173");
    expect(safeOrigin("http://shop.example")).toBeNull();
    expect(safeOrigin("https://shop.example/path")).toBeNull();
    expect(safeOrigin("javascript:alert(1)")).toBeNull();
    expect(safeOrigin("null")).toBeNull();
    expect(safeOrigin(undefined)).toBeNull();
  });

  it("builds the widget URL and drops bad options", () => {
    const u = new URL(
      widgetUrl(
        "https://pb.example",
        { amount: "5", route: "ngn-p2p", chain: "x y", lock: true },
        "https://shop.example",
      ),
    );
    expect(u.origin + u.pathname).toBe("https://pb.example/widget.html");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      amount: "5",
      route: "ngn-p2p",
      lock: "1",
      parent: "https://shop.example",
    });
    expect(new URL(widgetUrl("https://pb.example", { amount: "1e9" }, "null")).search).toBe("");
  });

  it("reads only known routes and chains, and locks only a complete preset", () => {
    const r = readWidgetParams(
      "?amount=5&route=ngn-p2p&chain=stellar&lock=1&parent=https://shop.example",
      ROUTES,
      CHAINS,
    );
    expect(r).toEqual({
      preset: { amount: "5", routeId: "ngn-p2p", chainId: "stellar", lock: true },
      parent: "https://shop.example",
    });
    const bad = readWidgetParams("?amount=-1&route=evil&chain=btc&lock=1&parent=http://evil.example", ROUTES, CHAINS);
    expect(bad).toEqual({
      preset: { amount: undefined, routeId: undefined, chainId: undefined, lock: false },
      parent: null,
    });
  });

  it("recognises only well-formed widget events", () => {
    expect(isWidgetEvent({ type: "pinkbunny", event: "done" })).toBe(true);
    expect(isWidgetEvent({ type: "pinkbunny", event: "stage", stage: "lock" })).toBe(true);
    expect(isWidgetEvent({ type: "pinkbunny", event: "resize", height: 640 })).toBe(true);
    expect(isWidgetEvent({ type: "pinkbunny", event: "resize", height: "640" })).toBe(false);
    expect(isWidgetEvent({ type: "pinkbunny", event: "stage", stage: "<img>" })).toBe(false);
    expect(isWidgetEvent({ type: "other", event: "done" })).toBe(false);
    expect(isWidgetEvent(null)).toBe(false);
  });
});
