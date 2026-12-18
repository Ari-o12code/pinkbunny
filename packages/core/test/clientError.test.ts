import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { clientReport } from "../src/clientError";

describe("clientReport", () => {
  it("keeps the error and masks keys, hashes, numbers and emails", () => {
    const g = Keypair.random().publicKey();
    const line = clientReport({
      stage: "details",
      wallet: "Freighter",
      name: "AnchorError",
      message: `token 400 for ${g} tx 0xabcdef0123456789 acct 0123456789 me@x.io ${"A".repeat(60)}\n`,
      build: "1cd6628",
      extra: "dropped",
    });
    expect(line).toContain('stage="details"');
    expect(line).toContain("token 400");
    for (const leak of [g, "0xabcdef", "0123456789", "me@x.io", "A".repeat(60), "dropped", "\n"])
      expect(line).not.toContain(leak);
  });

  it("caps long fields and ignores non-strings", () => {
    const line = clientReport({ stage: "ab ".repeat(30), message: { a: 1 } });
    expect(line).toContain(`stage="${"ab ".repeat(30).slice(0, 40)}"`);
    expect(line).toContain('message=""');
  });
});
