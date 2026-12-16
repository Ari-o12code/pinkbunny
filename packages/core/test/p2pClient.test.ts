import { describe, expect, it } from "vitest";
import { Account, Keypair, TransactionBuilder, type Transaction, type xdr } from "@stellar/stellar-sdk";
import { escrowCall, escrowOp, p2pBase, STELLAR } from "../src/index.js";

const contract = "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY";
const kp = Keypair.random();
const signer = { publicKey: () => kp.publicKey(), signTx: async (t: Transaction) => t.sign(kp) };
const lp = Keypair.random().publicKey();
const ref = "07".repeat(32);

const xdrOf = (op: xdr.Operation) =>
  new TransactionBuilder(new Account(kp.publicKey(), "1"), { fee: "100", networkPassphrase: STELLAR.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build()
    .toXDR();

/** A relayer that builds the given op and records what it is sent. */
function relayer(op: xdr.Operation) {
  const sent: { path: string; body: Record<string, string> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init.body)) as Record<string, string>;
    sent.push({ path, body });
    const out =
      path === "/v1/escrow/build"
        ? { transaction: xdrOf(op), network_passphrase: STELLAR.passphrase }
        : { hash: "ab".repeat(32) };
    return new Response(JSON.stringify(out), { status: 200 });
  }) as typeof fetch;
  return { f, sent };
}

const openReq = { fn: "open" as const, lp, amount: "2", payout_ref: ref };
const openOp = (over: { lp?: string; amount?: bigint; ref?: string } = {}) =>
  escrowOp(contract, "open", {
    user: kp.publicKey(),
    lp: over.lp ?? lp,
    amount: over.amount ?? 20_000_000n,
    payoutRef: Uint8Array.from(Buffer.from(over.ref ?? ref, "hex")),
  });

describe("escrow calls from the device", () => {
  it("signs the open it asked for and submits it", async () => {
    const r = relayer(openOp());
    const hash = await escrowCall(signer, "https://r.test", { contract, lps: [lp] }, openReq, r.f);
    expect(hash).toBe("ab".repeat(32));
    expect(r.sent[0].body).toMatchObject({ fn: "open", account: kp.publicKey(), amount: "2" });
    const signed = TransactionBuilder.fromXDR(r.sent[1].body.transaction, STELLAR.passphrase) as Transaction;
    expect(signed.signatures).toHaveLength(1);
  });

  it.each([
    ["a bigger amount", openOp({ amount: 30_000_000n })],
    ["another payout", openOp({ ref: "08".repeat(32) })],
    ["a release", escrowOp(contract, "release", 1n)],
  ])("refuses to sign %s", async (_, op) => {
    const r = relayer(op);
    await expect(escrowCall(signer, "https://r.test", { contract, lps: [lp] }, openReq, r.f)).rejects.toThrow();
    expect(r.sent).toHaveLength(1);
  });

  it("checks the order id on a release", async () => {
    const r = relayer(escrowOp(contract, "release", 5n));
    const req = { fn: "release" as const, order_id: "4" };
    await expect(escrowCall(signer, "https://r.test", { contract, lps: [lp] }, req, r.f)).rejects.toThrow("different");
    const ok = relayer(escrowOp(contract, "release", 4n));
    await expect(escrowCall(signer, "https://r.test", { contract, lps: [lp] }, req, ok.f)).resolves.toBeTruthy();
  });

  it("finds the P2P server next to SEP-24", () => {
    expect(p2pBase({ sep24: "https://a.test/anchor/sep24", currencies: [] })).toBe("https://a.test/anchor");
    expect(() => p2pBase({ sep24: "https://a.test/transfer", currencies: [] })).toThrow();
  });
});
