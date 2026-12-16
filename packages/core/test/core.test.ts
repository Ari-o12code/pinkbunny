import { describe, expect, it } from "vitest";
import { Account, Asset, Keypair, Networks, StrKey } from "@stellar/stellar-sdk";
import { Keypair as SolKeypair, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import {
  DOMAIN,
  associatedTokenAddress,
  FINALITY_STANDARD,
  SOLANA,
  STELLAR,
  BurnGuardError,
  buildCctpMessage,
  buildDepositForBurnWithHook,
  buildSponsoredAccountTx,
  checkAttestedMessage,
  ReplayGuard,
  SOURCES,
  contractToBytes32,
  decodeBurnParams,
  decodeForwarderHookData,
  encodeForwarderHookData,
  guardBurn,
  mintAndForwardOp,
  parseCctpMessage,
  pollAttestation,
  toHex,
  units6ToStellar7,
  units6ToString,
  usdcToUnits6,
} from "../src/index.js";

// Run scripts/fetch-idl.sh first.
const idl = JSON.parse(readFileSync(new URL("../.cache/token_messenger_minter_v2.json", import.meta.url), "utf8"));
const user = Keypair.random().publicKey();
const fwd = contractToBytes32(STELLAR.cctpForwarder);
const owner = (await SolKeypair.generate()).publicKey;
const eventData = (await SolKeypair.generate()).publicKey;

function burn(over: Partial<Parameters<typeof buildDepositForBurnWithHook>[2]> = {}) {
  return buildDepositForBurnWithHook(owner, eventData, {
    amount: usdcToUnits6("1.5"),
    destinationDomain: DOMAIN.stellar,
    mintRecipient: fwd,
    destinationCaller: fwd,
    maxFee: 0n,
    minFinalityThreshold: FINALITY_STANDARD,
    hookData: encodeForwarderHookData(user),
    ...over,
  });
}

// Circle's reference encoder from circlefin/stellar-cctp examples/stellar-utils.ts.
function circleReferenceHook(r: string) {
  const rb = Buffer.from(r, "utf8");
  const h = Buffer.alloc(32 + rb.length);
  h.writeUInt32BE(0, 24);
  h.writeUInt32BE(rb.length, 28);
  rb.copy(h, 32);
  return new Uint8Array(h);
}

describe("hook data", () => {
  it("matches Circle's reference encoder byte for byte", () => {
    for (const r of [user, STELLAR.usdcContract])
      expect(toHex(encodeForwarderHookData(r))).toBe(toHex(circleReferenceHook(r)));
  });
  it("round-trips and keeps an integrator payload", () => {
    const d = decodeForwarderHookData(encodeForwarderHookData(user, new Uint8Array([1, 2, 3])));
    expect(d).toMatchObject({ version: 0, recipient: user });
    expect([...d.extra]).toEqual([1, 2, 3]);
  });
  it("refuses a recipient that is not a Stellar address", () => {
    expect(() => encodeForwarderHookData(owner.toBase58())).toThrow();
  });
});

describe("amounts", () => {
  it("uses integer 6-decimal units and scales by 10 for Stellar", () => {
    expect(usdcToUnits6("1.5")).toBe(1_500_000n);
    expect(units6ToStellar7(1_500_000n)).toBe(15_000_000n);
    expect(units6ToString(1_500_000n)).toBe("1.500000");
    expect(() => usdcToUnits6("1.1234567")).toThrow();
  });
});

describe("Solana burn instruction", () => {
  it("matches the IDL: discriminator, account order, writable and signer flags", async () => {
    const ix = await burn();
    const def = (idl as any).instructions.find((i: any) => i.name === "deposit_for_burn_with_hook");
    expect([...ix.data.subarray(0, 8)]).toEqual(def.discriminator);
    expect(ix.keys.length).toBe(def.accounts.length);
    def.accounts.forEach((a: any, i: number) => {
      expect([a.name, ix.keys[i].isWritable, ix.keys[i].isSigner]).toEqual([a.name, !!a.writable, !!a.signer]);
      if (a.address) expect(ix.keys[i].pubkey.toBase58()).toBe(a.address);
    });
  });
  it("derives the IDL-pinned PDAs from their declared seeds", async () => {
    const ix = await burn();
    const def = (idl as any).instructions.find((i: any) => i.name === "deposit_for_burn_with_hook");
    const tmm = new PublicKey(SOLANA.messengerMinterV2);
    for (const [i, a] of def.accounts.entries()) {
      if (!a.pda) continue;
      const seeds = a.pda.seeds.map((s: any) =>
        s.kind === "const"
          ? new Uint8Array(s.value)
          : s.path === "owner"
            ? owner.toBytes()
            : new PublicKey(SOLANA.usdcMint).toBytes(),
      );
      expect(ix.keys[i].pubkey.toBase58()).toBe((await PublicKey.findProgramAddress(seeds, tmm))[0].toBase58());
    }
  });
  it("round-trips its arguments", async () => {
    const p = decodeBurnParams(new Uint8Array((await burn()).data));
    expect(p.amount).toBe(1_500_000n);
    expect(p.destinationDomain).toBe(27);
    expect(toHex(p.mintRecipient)).toBe(toHex(fwd));
    expect(p.minFinalityThreshold).toBe(2000);
  });
});

describe("burn guard", () => {
  const ok = { expectedRecipient: user, recipientHasTrustline: true };
  it("passes a correct burn", async () => {
    const ix = await burn();
    expect(() => guardBurn(ix, ok)).not.toThrow();
  });
  const wallet = new Uint8Array(StrKey.decodeEd25519PublicKey(user));
  const bad: [string, any, any?][] = [
    ["mintRecipient set to the user's wallet", { mintRecipient: wallet }],
    ["destinationCaller left empty", { destinationCaller: new Uint8Array(32) }],
    ["destinationCaller set to the wallet", { destinationCaller: wallet }],
    ["wrong destination domain", { destinationDomain: DOMAIN.baseSepolia }],
    ["hook names a different account", { hookData: encodeForwarderHookData(Keypair.random().publicKey()) }],
    ["fee eats the amount", { maxFee: usdcToUnits6("1.5") }],
    ["no trustline yet", {}, { ...ok, recipientHasTrustline: false }],
    ["over the test cap", {}, { ...ok, maxAmount: 1_000_000n }],
  ];
  for (const [name, over, ctx] of bad)
    it(`refuses: ${name}`, async () => {
      const ix = await burn(over);
      expect(() => guardBurn(ix, ctx ?? ok)).toThrow(BurnGuardError);
    });
  it("refuses a non-zero hook version", async () => {
    const h = encodeForwarderHookData(user);
    h[27] = 1;
    const ix = await burn({ hookData: h });
    expect(() => guardBurn(ix, ok)).toThrow(BurnGuardError);
  });
});

describe("sponsored hidden account", () => {
  it("uses the issuer whose contract id is Circle's testnet USDC", () => {
    expect(new Asset("USDC", STELLAR.usdcIssuer).contractId(Networks.TESTNET)).toBe(STELLAR.usdcContract);
  });
  it("builds begin, create(0 XLM), trust USDC, end, with the right sources", () => {
    const sponsor = Keypair.random();
    const u = Keypair.random();
    const tx = buildSponsoredAccountTx({ sponsor: new Account(sponsor.publicKey(), "100"), newAccount: u.publicKey() });
    expect(tx.operations.map((o) => o.type)).toEqual([
      "beginSponsoringFutureReserves",
      "createAccount",
      "changeTrust",
      "endSponsoringFutureReserves",
    ]);
    expect(tx.source).toBe(sponsor.publicKey());
    expect((tx.operations[1] as any).startingBalance).toBe("0.0000000");
    expect(tx.operations[2].source).toBe(u.publicKey());
    expect(tx.operations[3].source).toBe(u.publicKey());
    tx.sign(sponsor, u);
    expect(tx.signatures.length).toBe(2);
  });
});

describe("attested message check and mint_and_forward", () => {
  const msg = (over: any = {}) =>
    toHex(
      buildCctpMessage({
        version: 1,
        sourceDomain: DOMAIN.solana,
        destinationDomain: DOMAIN.stellar,
        nonce: new Uint8Array(32).fill(7),
        sender: SOURCES[DOMAIN.solana].messenger,
        recipient: contractToBytes32(STELLAR.messengerMinter),
        destinationCaller: fwd,
        minFinalityThreshold: 2000,
        finalityThresholdExecuted: 2000,
        ...over,
        burn: {
          version: 1,
          burnToken: SOURCES[DOMAIN.solana].usdc,
          mintRecipient: fwd,
          amount: 1_500_000n,
          messageSender: new Uint8Array(32),
          maxFee: 0n,
          feeExecuted: 0n,
          expirationBlock: 0n,
          hookData: encodeForwarderHookData(user),
          ...over.burn,
        },
      }),
    );
  const problems = (over: any, expect: any = {}) =>
    checkAttestedMessage(msg(over), { recipient: user, ...expect }).problems;
  it("parses what it builds", () => expect(parseCctpMessage(Buffer.from(msg(), "hex")).burn.amount).toBe(1_500_000n));
  it("accepts the expected message", () =>
    expect(checkAttestedMessage(msg(), { recipient: user, amount: 1_500_000n }).ok).toBe(true));
  it("flags a message for someone else", () =>
    expect(checkAttestedMessage(msg(), { recipient: Keypair.random().publicKey() }).problems).toContain(
      "hook recipient differs",
    ));
  it.each([
    ["message version", { version: 2 }, "not a CCTP V2 burn"],
    ["burn version", { burn: { version: 0 } }, "not a CCTP V2 burn"],
    ["sender", { sender: new Uint8Array(32).fill(1) }, "sender is not the source TokenMessenger"],
    ["burn token", { burn: { burnToken: new Uint8Array(32).fill(2) } }, "burn token is not USDC"],
    ["source domain", { sourceDomain: DOMAIN.baseSepolia }, "unexpected source domain"],
    ["destination", { destinationDomain: 6 }, "destination is not Stellar"],
    ["zero amount", { burn: { amount: 0n } }, "amount is zero"],
    ["fee", { burn: { maxFee: 10n, feeExecuted: 11n } }, "fee out of range"],
    ["hook data", { burn: { hookData: new Uint8Array(5) } }, "hook data unreadable"],
  ])("rejects a bad %s", (_label, over, problem) => expect(problems(over)).toContain(problem));
  it("caps the amount", () => expect(problems({}, { maxAmount: 1_000_000n })).toContain("amount over cap"));
  it("accepts a Base Sepolia burn from Base's messenger and USDC", () => {
    const base = SOURCES[DOMAIN.baseSepolia];
    const over = { sourceDomain: DOMAIN.baseSepolia, sender: base.messenger, burn: { burnToken: base.usdc } };
    expect(problems(over, { sourceDomain: DOMAIN.baseSepolia })).toEqual([]);
    expect(problems(over)).toContain("unexpected source domain");
  });
  it("refuses a truncated message", () =>
    expect(() => checkAttestedMessage(msg().slice(0, 200), { recipient: user })).toThrow());
  it("claims each message once", () => {
    const store = new Set<string>();
    const g = new ReplayGuard(store);
    const { key } = checkAttestedMessage(msg(), { recipient: user });
    expect(g.claim(key)).toBe(true);
    expect(g.claim(key)).toBe(false);
    expect(new ReplayGuard(store).claim(key)).toBe(false);
    g.release(key);
    expect(g.claim(key)).toBe(true);
    expect(g.claim(checkAttestedMessage(msg({ nonce: new Uint8Array(32).fill(8) }), { recipient: user }).key)).toBe(
      true,
    );
  });
  it("builds the forwarder call with two byte arguments", () => {
    const op = mintAndForwardOp(msg(), "ab".repeat(65));
    const j = JSON.parse(JSON.stringify(op)).body.invoke_host_function.host_function.invoke_contract;
    expect(j.contract_address).toBe(STELLAR.cctpForwarder);
    expect(j.function_name).toBe("mint_and_forward");
    expect(j.args.map((a: any) => Object.keys(a)[0])).toEqual(["bytes", "bytes"]);
    expect(j.args[1].bytes).toBe("ab".repeat(65));
  });
});

describe("Iris poller", () => {
  it("waits through 404 and pending, then returns the complete message", async () => {
    const replies = [
      { status: 404 },
      { status: 200, body: { messages: [{ status: "pending_confirmations", attestation: "PENDING", message: "0x" }] } },
      { status: 200, body: { messages: [{ status: "complete", attestation: "0xaa", message: "0xbb" }] } },
    ];
    const waits: string[] = [];
    let calls = 0;
    const fetchFn = (async (url: string) => {
      expect(url).toContain("/v2/messages/5?transactionHash=sig123");
      const r = replies[calls++];
      return { ok: r.status === 200, status: r.status, json: async () => r.body } as any;
    }) as any;
    const m = await pollAttestation({
      sourceDomain: 5,
      txHash: "sig123",
      fetchFn,
      sleep: async () => {},
      onWait: (w) => waits.push(w),
    });
    expect(m.attestation).toBe("0xaa");
    expect(waits).toEqual(["not indexed yet", "status pending_confirmations"]);
  });
});

describe("SPL token helpers", () => {
  it("derives the same associated token address as @solana/spl-token", async () => {
    const owner = new PublicKey("5KsYLqzrxsRAiXZpX54mnJoo2ahhX8TmSP2qWKMLZToz");
    expect((await associatedTokenAddress(new PublicKey(SOLANA.usdcMint), owner)).toBase58()).toBe(
      "6823FGR9mmt5pLcYVEf3vCcpFE6JFcRaQwcq2Bq5e6KZ",
    );
  });
});
