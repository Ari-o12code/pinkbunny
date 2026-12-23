import { describe, expect, it } from "vitest";
import { Account, Asset, BASE_FEE, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";
import { buildSponsoredAccountTx } from "@cashout/core/src/sponsor";
import { signedBy } from "@cashout/core/src/signatures";
import { deviceSigner, type KeyStore } from "../src/services/deviceKey";
import { openAccount, payAnchor, requestMint, RelayerError } from "../src/services/relayer";
import { stellarShortfall } from "../src/services/stellarPay";
import { lowUsdc, shortfallError } from "../src/wallets/shortfall";
import { LowUsdcError } from "../src/userError";
import { connectHosts } from "../vite.config";

const memoryStore = (): KeyStore & { pair?: CryptoKeyPair } => {
  const s: KeyStore & { pair?: CryptoKeyPair } = {
    get: async () => s.pair,
    set: async (p) => void (s.pair = p),
  };
  return s;
};

const sponsor = Keypair.random();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("device key", () => {
  it("keeps one non-extractable key and signs transactions with it", async () => {
    const store = memoryStore();
    const signer = await deviceSigner(store);
    expect((await deviceSigner(store)).publicKey()).toBe(signer.publicKey());
    expect(store.pair!.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("pkcs8", store.pair!.privateKey)).rejects.toThrow();
    const tx = buildSponsoredAccountTx({
      sponsor: new Account(sponsor.publicKey(), "1"),
      newAccount: signer.publicKey(),
    });
    await signer.signTx(tx);
    expect(signedBy(tx, signer.publicKey())).toBe(true);
  });
});

describe("relayer client", () => {
  const fakeRelayer = (build: (user: string) => string) => {
    const calls: { url: string; body: Record<string, string> }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ url, body });
      if (url.endsWith("/v1/accounts"))
        return json({ transaction: build(body.account), network_passphrase: STELLAR.passphrase });
      return json({ hash: "h" });
    }) as typeof fetch;
    return { f, calls };
  };

  it("signs and submits only its own account opening", async () => {
    const signer = await deviceSigner(memoryStore());
    const good = fakeRelayer((user) =>
      buildSponsoredAccountTx({ sponsor: new Account(sponsor.publicKey(), "1"), newAccount: user }).toXDR(),
    );
    expect(await openAccount(signer, "https://r.test", good.f)).toBe("opened");
    const sent = TransactionBuilder.fromXDR(good.calls[1].body.transaction, STELLAR.passphrase);
    expect(signedBy(sent as never, signer.publicKey())).toBe(true);

    const other = fakeRelayer(() =>
      buildSponsoredAccountTx({
        sponsor: new Account(sponsor.publicKey(), "1"),
        newAccount: Keypair.random().publicKey(),
      }).toXDR(),
    );
    await expect(openAccount(signer, "https://r.test", other.f)).rejects.toThrow(RelayerError);
    expect(other.calls).toHaveLength(1);

    const drain = fakeRelayer((user) =>
      new TransactionBuilder(new Account(user, "1"), { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
        .addOperation(Operation.payment({ destination: sponsor.publicKey(), asset: Asset.native(), amount: "1" }))
        .setTimeout(60)
        .build()
        .toXDR(),
    );
    await expect(openAccount(signer, "https://r.test", drain.f)).rejects.toThrow();
    expect(drain.calls).toHaveLength(1);
  });

  it("opens again when a parallel opening took the sponsor's sequence number", async () => {
    const signer = await deviceSigner(memoryStore());
    const build = (user: string, seq: string) =>
      buildSponsoredAccountTx({ sponsor: new Account(sponsor.publicKey(), seq), newAccount: user }).toXDR();
    const attempts = (submits: number[]) => {
      let builds = 0;
      const f = (async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        if (url.endsWith("/v1/accounts"))
          return json({ transaction: build(body.account, String(++builds)), network_passphrase: STELLAR.passphrase });
        const code = submits.shift() ?? 200;
        return code === 200 ? json({ hash: "h" }) : json({ error: "submission failed" }, code);
      }) as typeof fetch;
      return { f, builds: () => builds };
    };
    const clash = attempts([502]);
    expect(await openAccount(signer, "https://r.test", clash.f)).toBe("opened");
    expect(clash.builds()).toBe(2);
    const refused = attempts([400]);
    await expect(openAccount(signer, "https://r.test", refused.f)).rejects.toThrow(RelayerError);
    expect(refused.builds()).toBe(1);
    const down = attempts([502, 502, 502]);
    await expect(openAccount(signer, "https://r.test", down.f)).rejects.toThrow(RelayerError);
    expect(down.builds()).toBe(3);
  });

  it("reports an existing account and waits for a pending mint", async () => {
    const signer = await deviceSigner(memoryStore());
    expect(
      await openAccount(signer, "https://r.test", (async () => json({ error: "exists" }, 409)) as typeof fetch),
    ).toBe("exists");
    let n = 0;
    const f = (async () =>
      ++n < 3 ? json({ status: "pending" }, 202) : json({ hash: "abc", amount: "1" })) as typeof fetch;
    const r = await requestMint(
      { source_domain: 5, tx_hash: "x", recipient: signer.publicKey() },
      { fetch: f, waitMs: 1 },
    );
    expect(r?.hash).toBe("abc");
    expect(n).toBe(3);
    const done = (async () => json({ error: "already relayed" }, 409)) as typeof fetch;
    expect(await requestMint({ source_domain: 5, tx_hash: "x", recipient: "G" }, { fetch: done })).toBeNull();
    const clash = (async () => json({ error: "something else" }, 409)) as typeof fetch;
    await expect(requestMint({ source_domain: 5, tx_hash: "x", recipient: "G" }, { fetch: clash })).rejects.toThrow(
      "something else",
    );
    const refused = (async () => json({ error: "wrong recipient" }, 422)) as typeof fetch;
    await expect(requestMint({ source_domain: 5, tx_hash: "x", recipient: "G" }, { fetch: refused })).rejects.toThrow(
      "wrong recipient",
    );
  });
});

describe("anchor payment", () => {
  it("signs a USDC payment with the anchor's memo and sends it to the relayer", async () => {
    const signer = await deviceSigner(memoryStore());
    const anchor = Keypair.random().publicKey();
    let sent = "";
    const f = (async (url: string, init?: RequestInit) => {
      if (url.includes("/accounts/")) return json({ sequence: "42" });
      sent = JSON.parse(String(init!.body)).transaction;
      return json({ hash: "paid" });
    }) as typeof fetch;
    const hash = await payAnchor(
      signer,
      { destination: anchor, amount: "25", memo: "abc", memoType: "text" },
      { fetch: f },
    );
    expect(hash).toBe("paid");
    const tx = TransactionBuilder.fromXDR(
      sent,
      STELLAR.passphrase,
    ) as never as import("@stellar/stellar-sdk").Transaction;
    expect(tx.source).toBe(signer.publicKey());
    expect(tx.sequence).toBe("43");
    expect(new TextDecoder().decode(tx.memo.value as Uint8Array)).toBe("abc");
    expect(signedBy(tx, signer.publicKey())).toBe(true);
  });
});

describe("content security policy", () => {
  it("allows our anchor and relayer and nothing else extra", () => {
    const prod = connectHosts({
      VITE_ANCHOR_DOMAIN: "anchor.pinkbunny.test",
      VITE_RELAYER_URL: "https://relay.pinkbunny.test/api",
    });
    expect(prod).toContain("https://anchor.pinkbunny.test");
    expect(prod).toContain("https://relay.pinkbunny.test");
    expect(connectHosts({})).toContain("http://localhost:8787");
  });
});

describe("wallet balance check", () => {
  const usdc = (balance: string) => ({
    asset_type: "credit_alphanum4",
    asset_code: "USDC",
    asset_issuer: STELLAR.usdcIssuer,
    balance,
  });
  const horizon = (balances: unknown[], xlmCost = "5") =>
    (async (url: string | URL) =>
      String(url).includes("/paths/")
        ? json({ _embedded: { records: [{ source_amount: xlmCost, path: [] }] } })
        : json({ subentry_count: 1, balances })) as typeof fetch;

  it("passes when the wallet holds the USDC or enough XLM to swap", async () => {
    expect(await stellarShortfall("G", "1", "https://h", horizon([usdc("2")]))).toBeNull();
    expect(
      await stellarShortfall("G", "1", "https://h", horizon([{ asset_type: "native", balance: "20" }])),
    ).toBeNull();
  });

  it("explains when USDC and spare XLM both fall short", async () => {
    const f = horizon([usdc("0.5"), { asset_type: "native", balance: "3" }]);
    const short = (await stellarShortfall("G", "1", "https://h", f))!;
    expect(short).toMatch(/holds 0.5 USDC and not enough XLM/);
    expect(shortfallError(short)).toBeInstanceOf(LowUsdcError);
    const missing = (async () => new Response("", { status: 404 })) as typeof fetch;
    expect(await stellarShortfall("G", "1", "https://h", missing)).toMatch(/not funded/);
  });

  it("words a low USDC balance with both amounts", () => {
    expect(lowUsdc(500_000n, 1_000_000n, "Base Sepolia")).toMatch(
      /holds 0.5 USDC on Base Sepolia, less than the 1 USDC/,
    );
    expect(lowUsdc(1_000_000n, 1_000_000n, "Base Sepolia")).toBeNull();
  });
});
