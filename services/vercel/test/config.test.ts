import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { HOSTED_ESCROW, TEST_ANCHOR_ACCOUNT, hostedEnv } from "../src/config";

const master = "a".repeat(40);

describe("hostedEnv", () => {
  it("derives distinct, stable keys from the master secret", () => {
    const a = hostedEnv({ PINKBUNNY_SECRET: master });
    const b = hostedEnv({ PINKBUNNY_SECRET: master });
    expect(a).toEqual(b);
    const keys = [a.ANCHOR_SIGNING_SECRET, a.ANCHOR_DISTRIBUTION_SECRET, a.RELAYER_SPONSOR_SECRET];
    expect(new Set(keys).size).toBe(3);
    expect(a.ANCHOR_DISTRIBUTION_ACCOUNT).toBe(Keypair.fromSecret(a.ANCHOR_DISTRIBUTION_SECRET!).publicKey());
    expect(a.RELAYER_PAYEES).toBe(`${a.ANCHOR_DISTRIBUTION_ACCOUNT},${TEST_ANCHOR_ACCOUNT}`);
    expect(a.ANCHOR_JWT_SECRET).toHaveLength(43);
    expect(a.ESCROW_CONTRACT).toBe(HOSTED_ESCROW);
    expect(a.ESCROW_LPS).toBe(a.ANCHOR_DISTRIBUTION_ACCOUNT);
  });

  it("lets an explicit escrow win and opens none without the master secret", () => {
    expect(hostedEnv({ PINKBUNNY_SECRET: master, ESCROW_CONTRACT: "COTHER" }).ESCROW_CONTRACT).toBe("COTHER");
    expect(hostedEnv({}).ESCROW_CONTRACT).toBeUndefined();
  });

  it("keeps explicit values and fills the domain", () => {
    const signing = Keypair.random().secret();
    const e = hostedEnv({
      PINKBUNNY_SECRET: master,
      ANCHOR_SIGNING_SECRET: signing,
      PINKBUNNY_DOMAIN: "x.example",
    });
    expect(e.ANCHOR_SIGNING_SECRET).toBe(signing);
    expect(e.ANCHOR_BASE_URL).toBe("https://x.example/anchor");
    expect(e.RELAYER_ALLOWED_ORIGINS).toBe("https://x.example");
  });

  it("uses the site domain on Vercel", () => {
    const e = hostedEnv({ VERCEL: "1" });
    expect(e.ANCHOR_HOME_DOMAIN).toBe("www.pinkbunny.app");
    expect(e.ANCHOR_BASE_URL).toBe("https://www.pinkbunny.app/anchor");
  });

  it("rejects a short master secret", () => {
    expect(() => hostedEnv({ PINKBUNNY_SECRET: "short" })).toThrow(/32/);
  });
});
