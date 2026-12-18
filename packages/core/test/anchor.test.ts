import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, Transaction, WebAuth } from "@stellar/stellar-sdk";
import { sep10Token, type AnchorToml } from "../src/index.js";

const server = Keypair.random();
const domain = "anchor.example";
const toml: AnchorToml = { webAuth: `https://${domain}/auth`, signingKey: server.publicKey(), currencies: ["USDC"] };

function fakeAnchor(signingKey = server, failures: number[] = []) {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const fail = init && failures.shift();
    if (fail) return new Response("{}", { status: fail });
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

  it("tries a fresh challenge once when the server stumbles", async () => {
    fakeAnchor(server, [503]);
    await expect(sep10Token(domain, toml, Keypair.random())).resolves.toBe("jwt");
  });

  it("does not retry a refusal, a second failure, or a wallet signer", async () => {
    fakeAnchor(server, [400]);
    await expect(sep10Token(domain, toml, Keypair.random())).rejects.toThrow("token 400");
    fakeAnchor(server, [504, 504]);
    await expect(sep10Token(domain, toml, Keypair.random())).rejects.toThrow("token 504");
    const key = Keypair.random();
    const wallet = { publicKey: () => key.publicKey(), signTx: vi.fn(async (tx: Transaction) => tx.sign(key)) };
    fakeAnchor(server, [503]);
    await expect(sep10Token(domain, toml, wallet as never)).rejects.toThrow("token 503");
    expect(wallet.signTx).toHaveBeenCalledTimes(1);
  });
});
