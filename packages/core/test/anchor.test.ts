import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, Transaction, WebAuth } from "@stellar/stellar-sdk";
import { sep10Token, type AnchorToml } from "../src/index.js";

const server = Keypair.random();
const domain = "anchor.example";
const toml: AnchorToml = { webAuth: `https://${domain}/auth`, signingKey: server.publicKey(), currencies: ["USDC"] };

function fakeAnchor(signingKey = server) {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!init) {
      const account = new URL(url).searchParams.get("account")!;
      const transaction = WebAuth.buildChallengeTx(signingKey, account, domain, 300, Networks.TESTNET, domain);
      return new Response(JSON.stringify({ transaction, network_passphrase: Networks.TESTNET }));
    }
    const { transaction } = JSON.parse(String(init.body));
    const tx = new Transaction(transaction, Networks.TESTNET);
    const ok = tx.signatures.length === 2;
    return new Response(JSON.stringify(ok ? { token: "jwt" } : {}), { status: ok ? 200 : 400 });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("SEP-10", () => {
  it("signs a valid challenge and returns the token", async () => {
    fakeAnchor();
    await expect(sep10Token(domain, toml, Keypair.random())).resolves.toBe("jwt");
  });

  it("refuses a challenge not signed by the anchor's key", async () => {
    fakeAnchor(Keypair.random());
    await expect(sep10Token(domain, toml, Keypair.random())).rejects.toThrow();
  });
});
