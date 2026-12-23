import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { EnvKeyError, publicKey, publicKeys, secretKey, text } from "../src/envKeys";

const kp = Keypair.random();
const file = "services/anchor/.env";

describe("env keys", () => {
  it("returns good keys", () => {
    expect(secretKey({ S: ` ${kp.secret()} ` }, "S", file)).toBe(kp.secret());
    expect(publicKey({ P: kp.publicKey() }, "P", file)).toBe(kp.publicKey());
    expect(publicKeys({ L: `${kp.publicKey()}, ${kp.publicKey()}` }, "L", file)).toHaveLength(2);
    expect(text({ T: "x" }, "T", file)).toBe("x");
  });

  it("names a blank key and how to fix it", () => {
    for (const env of [{}, { S: "" }, { S: "   " }])
      expect(() => secretKey(env, "S", file)).toThrow(
        new EnvKeyError(`S is not set. Run "pnpm demo" to make test keys, or fill in ${file}.`),
      );
    expect(() => text({ T: "" }, "T", file)).toThrow(/T is not set/);
    expect(() => publicKeys({ L: " , " }, "L", file)).toThrow(/L is not set/);
  });

  it("rejects placeholders and swapped keys", () => {
    expect(() => secretKey({ S: "S..." }, "S", file)).toThrow(/S is not a Stellar secret key/);
    expect(() => secretKey({ S: kp.publicKey() }, "S", file)).toThrow(/not a Stellar secret key/);
    expect(() => publicKey({ P: kp.secret() }, "P", file)).toThrow(/P is not a Stellar account/);
    expect(() => publicKeys({ L: `${kp.publicKey()},G...` }, "L", file)).toThrow(/not a Stellar account/);
  });

  it("never echoes the value", () => {
    try {
      secretKey({ S: kp.publicKey() }, "S", file);
    } catch (e) {
      expect(String(e)).not.toContain(kp.publicKey());
    }
  });
});
