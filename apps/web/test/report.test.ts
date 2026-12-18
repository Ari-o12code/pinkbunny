import { describe, expect, it, vi } from "vitest";
import { reportError } from "../src/services/report";
import { UserError } from "../src/userError";

describe("reportError", () => {
  it("sends the real error behind the plain line and skips our own messages", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    reportError(new UserError("Your waiting USDC is less than this amount."), "details", "Freighter", f);
    expect(f).not.toHaveBeenCalled();
    reportError(Object.assign(new Error("token 400"), { name: "AnchorError", status: 400 }), "details", "Freighter", f);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/v1\/client-errors$/);
    expect(JSON.parse(String(init.body))).toMatchObject({
      stage: "details",
      wallet: "Freighter",
      name: "AnchorError",
      message: "token 400 (400)",
    });
  });
});
