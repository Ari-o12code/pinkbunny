import { describe, expect, it } from "vitest";
import { Account, Keypair, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import {
  DOMAIN,
  SOURCES,
  STELLAR,
  SponsorMeter,
  buildCctpMessage,
  contractToBytes32,
  encodeForwarderHookData,
  signedBy,
  toHex,
  type IrisMessage,
} from "@cashout/core";
import { createApp, type RelayerDeps } from "../src/app.js";

const sponsor = Keypair.random();
const fwd = contractToBytes32(STELLAR.cctpForwarder);
const SOL_SIG = "5".repeat(87);

const message = (recipient: string, amount = 2_000_000n, nonce = 7) =>
  toHex(
    buildCctpMessage({
      version: 1,
      sourceDomain: DOMAIN.solana,
      destinationDomain: DOMAIN.stellar,
      nonce: new Uint8Array(32).fill(nonce),
      sender: SOURCES[DOMAIN.solana].messenger,
      recipient: contractToBytes32(STELLAR.messengerMinter),
      destinationCaller: fwd,
      minFinalityThreshold: 2000,
      finalityThresholdExecuted: 2000,
      burn: {
        version: 1,
        burnToken: SOURCES[DOMAIN.solana].usdc,
        mintRecipient: fwd,
        amount,
        messageSender: new Uint8Array(32),
        maxFee: 0n,
        feeExecuted: 0n,
        expirationBlock: 0n,
        hookData: encodeForwarderHookData(recipient),
      },
    }),
  );

function setup(over: Partial<RelayerDeps> = {}) {
  let seq = 100n;
  const sent: Transaction[] = [];
  const deps: RelayerDeps = {
    sponsor,
    loadSponsor: async () => new Account(sponsor.publicKey(), String(seq++)),
    accountExists: async () => false,
    submitClassic: async (tx) => (sent.push(tx), "classic-hash"),
    prepare: async (tx) => tx,
    sendInvoke: async (tx) => (sent.push(tx), "invoke-hash"),
    getAttestation: async () => null,
    clientId: () => "client-1",
    ...over,
  };
  return { app: createApp(deps), sent };
}

const post = (app: ReturnType<typeof setup>["app"], path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const sponsorSigned = (tx: Transaction) => signedBy(tx, sponsor.publicKey());

describe("sponsored accounts", () => {
  it("builds, takes the user's signature and adds the sponsor's", async () => {
    const { app, sent } = setup();
    const user = Keypair.random();
    const r = await post(app, "/v1/accounts", { account: user.publicKey() });
    expect(r.status).toBe(200);
    const { transaction } = (await r.json()) as { transaction: string };
    const tx = TransactionBuilder.fromXDR(transaction, STELLAR.passphrase) as Transaction;
    expect(sponsorSigned(tx)).toBe(false);

    tx.sign(user);
    const s = await post(app, "/v1/accounts/submit", { transaction: tx.toXDR() });
    expect(s.status).toBe(200);
    expect(await s.json()).toEqual({ hash: "classic-hash", account: user.publicKey() });
    expect(sponsorSigned(sent[0])).toBe(true);
  });

  it("refuses an unsigned opening, an existing account and bad input", async () => {
    const { app } = setup();
    const user = Keypair.random();
    const { transaction } = (await (await post(app, "/v1/accounts", { account: user.publicKey() })).json()) as {
      transaction: string;
    };
    expect((await post(app, "/v1/accounts/submit", { transaction })).status).toBe(400);
    expect((await post(app, "/v1/accounts/submit", { transaction: "AAAA" })).status).toBe(400);
    expect((await post(app, "/v1/accounts", { account: "nope" })).status).toBe(400);
    const existing = setup({ accountExists: async () => true });
    expect((await post(existing.app, "/v1/accounts", { account: user.publicKey() })).status).toBe(409);
  });

  it("refuses a transaction that is not the opening shape", async () => {
    const { app, sent } = setup();
    const user = Keypair.random();
    const other = new TransactionBuilder(new Account(sponsor.publicKey(), "1"), {
      fee: "100",
      networkPassphrase: STELLAR.passphrase,
    })
      .addOperation(
        (await import("@stellar/stellar-sdk")).Operation.payment({
          destination: user.publicKey(),
          asset: (await import("@stellar/stellar-sdk")).Asset.native(),
          amount: "100",
        }),
      )
      .setTimeout(60)
      .build();
    other.sign(user);
    const r = await post(app, "/v1/accounts/submit", { transaction: other.toXDR() });
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("stops a client after the hourly limit", async () => {
    const meter = new SponsorMeter({
      maxFeeStroops: 200_000,
      maxInvokeFeeStroops: 50_000_000,
      dailyBudgetStroops: 1e12,
      perClientPerHour: 1,
    });
    const { app } = setup({ meter });
    const statuses = [];
    for (let i = 0; i < 2; i++) {
      const user = Keypair.random();
      const { transaction } = (await (await post(app, "/v1/accounts", { account: user.publicKey() })).json()) as {
        transaction: string;
      };
      const tx = TransactionBuilder.fromXDR(transaction, STELLAR.passphrase) as Transaction;
      tx.sign(user);
      statuses.push((await post(app, "/v1/accounts/submit", { transaction: tx.toXDR() })).status);
    }
    expect(statuses).toEqual([200, 429]);
  });
});

describe("mints", () => {
  const user = Keypair.random().publicKey();
  const att = (m: string): IrisMessage => ({ message: m, attestation: "ab".repeat(65), status: "complete" });

  it("waits while Circle has no attestation", async () => {
    const { app } = setup();
    const r = await post(app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user });
    expect(r.status).toBe(202);
  });

  it("checks the message, pays once and refuses a replay", async () => {
    const { app, sent } = setup({ getAttestation: async () => att(message(user)) });
    const body = { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user };
    const r = await post(app, "/v1/mints", body);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: "submitted", hash: "invoke-hash", amount: "2000000" });
    expect(sponsorSigned(sent[0])).toBe(true);
    expect((await post(app, "/v1/mints", body)).status).toBe(409);
  });

  it("refuses a message for another recipient, a tiny amount or a bad hash", async () => {
    const other = Keypair.random().publicKey();
    const wrong = setup({ getAttestation: async () => att(message(other)) });
    const r = await post(wrong.app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user });
    expect(r.status).toBe(422);
    expect(((await r.json()) as { problems: string[] }).problems).toContain("hook recipient differs");

    const tiny = setup({ getAttestation: async () => att(message(user, 10n)) });
    expect(
      (await post(tiny.app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user })).status,
    ).toBe(422);

    const { app } = setup();
    expect((await post(app, "/v1/mints", { source_domain: 99, tx_hash: SOL_SIG, recipient: user })).status).toBe(400);
    expect(
      (await post(app, "/v1/mints", { source_domain: DOMAIN.baseSepolia, tx_hash: SOL_SIG, recipient: user })).status,
    ).toBe(400);
  });

  it("frees the message for a retry when sending fails", async () => {
    let fail = true;
    const { app } = setup({
      getAttestation: async () => att(message(user)),
      sendInvoke: async () => {
        if (fail) throw new Error("rpc down");
        return "invoke-hash";
      },
    });
    const body = { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user };
    expect((await post(app, "/v1/mints", body)).status).toBe(502);
    fail = false;
    expect((await post(app, "/v1/mints", body)).status).toBe(200);
  });

  it("refuses a prepared call whose fee is over the cap", async () => {
    const { app, sent } = setup({
      getAttestation: async () => att(message(user)),
      prepare: async (tx) =>
        TransactionBuilder.cloneFrom(tx, { fee: "60000000", networkPassphrase: STELLAR.passphrase }).build(),
    });
    const r = await post(app, "/v1/mints", { source_domain: DOMAIN.solana, tx_hash: SOL_SIG, recipient: user });
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
  });
});

describe("browser access", () => {
  const site = "https://pinkbunny.test";
  it("answers CORS only for listed origins", async () => {
    const { app } = setup({ origins: [site] });
    const pre = (origin: string) => app.request("/v1/accounts", { method: "OPTIONS", headers: { origin } });
    const ok = await pre(site);
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(site);
    expect((await pre("https://evil.test")).status).toBe(403);
    const r = await app.request("/v1/accounts", {
      method: "POST",
      headers: { origin: "https://evil.test", "content-type": "application/json" },
      body: JSON.stringify({ account: Keypair.random().publicKey() }),
    });
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
  });
});
