import { beforeEach, describe, expect, it, vi } from "vitest";
import { Account, Keypair, Operation, TransactionBuilder, WebAuth, type Transaction } from "@stellar/stellar-sdk";
import { testnetUsdc } from "@cashout/core/src/sponsor";
import { STELLAR } from "@cashout/core/src/constants";
import { signedBy } from "@cashout/core/src/signatures";
import { payFromWallet, quoteXlm, usdcBalance } from "../src/services/stellarPay";

const freighter = vi.hoisted(() => ({
  isConnected: vi.fn(),
  requestAccess: vi.fn(),
  getNetworkDetails: vi.fn(),
  signTransaction: vi.fn(),
}));
vi.mock("@stellar/freighter-api", () => freighter);
const { connectFreighter } = await import("../src/wallets/freighter");

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const keySigner = (k: Keypair) => ({ publicKey: () => k.publicKey(), signTx: async (tx: Transaction) => tx.sign(k) });
const anchor = Keypair.random().publicKey();
const payout = { destination: anchor, amount: "25", memo: "m1", memoType: "text" as const };

function horizon(balances: unknown[] = []) {
  const posted: string[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/paths/strict-receive"))
      return json({
        _embedded: {
          records: [
            { source_amount: "120.0000000", path: [] },
            { source_amount: "100.0000000", path: [{ asset_type: "native" }] },
          ],
        },
      });
    if (u.endsWith("/transactions")) {
      posted.push(new URLSearchParams(String(init!.body)).get("tx")!);
      return json({ hash: "stellar-hash" });
    }
    return json({ sequence: "9", balances });
  }) as typeof fetch;
  return { f, posted };
}

describe("paying from a Stellar wallet", () => {
  it("reads the USDC balance for the right issuer only", async () => {
    const { f } = horizon([
      { asset_code: "USDC", asset_issuer: Keypair.random().publicKey(), balance: "99" },
      { asset_code: "USDC", asset_issuer: STELLAR.usdcIssuer, balance: "3.5" },
    ]);
    expect(await usdcBalance("G", STELLAR.horizon, f)).toBe(3.5);
  });

  it("pays USDC with the anchor's memo", async () => {
    const k = Keypair.random();
    const { f, posted } = horizon();
    expect(await payFromWallet(keySigner(k), payout, null, STELLAR.horizon, f)).toBe("stellar-hash");
    const tx = TransactionBuilder.fromXDR(posted[0], STELLAR.passphrase) as Transaction;
    const op = tx.operations[0] as { type: string; destination: string; amount: string };
    expect([op.type, op.destination, op.amount]).toEqual(["payment", anchor, "25.0000000"]);
    expect(signedBy(tx, k.publicKey())).toBe(true);
  });

  it("swaps XLM to exactly the USDC needed, capped at the best quote plus 2%", async () => {
    const k = Keypair.random();
    const { f, posted } = horizon();
    const swap = await quoteXlm("25", STELLAR.horizon, f);
    expect(swap.maxXlm).toBe("102.0000000");
    await payFromWallet(keySigner(k), payout, swap, STELLAR.horizon, f);
    const tx = TransactionBuilder.fromXDR(posted[0], STELLAR.passphrase) as Transaction;
    const op = tx.operations[0] as { type: string; destination: string; destAmount: string; sendMax: string };
    expect(op.type).toBe("pathPaymentStrictReceive");
    expect([op.destination, op.destAmount, op.sendMax]).toEqual([anchor, "25.0000000", "102.0000000"]);
  });
});

describe("Freighter", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    freighter.isConnected.mockResolvedValue({ isConnected: true });
  });
  const user = Keypair.random();
  const signsLikeFreighter = () =>
    freighter.signTransaction.mockImplementation(async (xdr: string) => {
      const tx = TransactionBuilder.fromXDR(xdr, STELLAR.passphrase) as Transaction;
      tx.sign(user);
      return { signedTxXdr: tx.toXDR(), signerAddress: user.publicKey() };
    });

  it("says Freighter is missing instead of waiting on a prompt that never opens", async () => {
    freighter.isConnected.mockResolvedValue({ isConnected: false });
    await expect(connectFreighter()).rejects.toThrow("isn't installed");
    expect(freighter.requestAccess).not.toHaveBeenCalled();
  });

  it("signs an anchor's sign-in challenge so the anchor accepts it", async () => {
    freighter.requestAccess.mockResolvedValue({ address: user.publicKey() });
    freighter.getNetworkDetails.mockResolvedValue({ networkPassphrase: STELLAR.passphrase });
    signsLikeFreighter();
    const server = Keypair.random();
    const home = "www.pinkbunny.app";
    const challenge = WebAuth.buildChallengeTx(server, user.publicKey(), home, 300, STELLAR.passphrase, home);
    const tx = TransactionBuilder.fromXDR(challenge, STELLAR.passphrase) as Transaction;
    await (await connectFreighter()).signTx(tx);
    const signers = [{ key: user.publicKey(), weight: 1, type: "ed25519_public_key" }] as never;
    expect(
      WebAuth.verifyChallengeTxThreshold(tx.toXDR(), server.publicKey(), STELLAR.passphrase, 1, signers, home, home),
    ).toEqual([user.publicKey()]);
  });

  it("refuses a wallet on another network", async () => {
    freighter.requestAccess.mockResolvedValue({ address: user.publicKey() });
    freighter.getNetworkDetails.mockResolvedValue({
      networkPassphrase: "Public Global Stellar Network ; September 2015",
    });
    await expect(connectFreighter()).rejects.toThrow("Testnet");
  });

  it("signs nothing after the wallet moves to mainnet", async () => {
    freighter.requestAccess.mockResolvedValue({ address: user.publicKey() });
    freighter.getNetworkDetails.mockResolvedValueOnce({ networkPassphrase: STELLAR.passphrase });
    freighter.getNetworkDetails.mockResolvedValue({
      networkPassphrase: "Public Global Stellar Network ; September 2015",
    });
    const signer = await connectFreighter();
    const { f, posted } = horizon();
    await expect(payFromWallet(signer, payout, null, STELLAR.horizon, f)).rejects.toThrow("Switch it to Testnet");
    expect(freighter.signTransaction).not.toHaveBeenCalled();
    expect(posted).toHaveLength(0);
  });

  it("keeps Freighter's signature and refuses a changed transaction", async () => {
    freighter.requestAccess.mockResolvedValue({ address: user.publicKey() });
    freighter.getNetworkDetails.mockResolvedValue({ networkPassphrase: STELLAR.passphrase });
    const { f, posted } = horizon();
    freighter.signTransaction.mockImplementation(async (xdr: string) => {
      const tx = TransactionBuilder.fromXDR(xdr, STELLAR.passphrase) as Transaction;
      tx.sign(user);
      return { signedTxXdr: tx.toXDR(), signerAddress: user.publicKey() };
    });
    const signer = await connectFreighter();
    await payFromWallet(signer, payout, null, STELLAR.horizon, f);
    expect(signedBy(TransactionBuilder.fromXDR(posted[0], STELLAR.passphrase) as Transaction, user.publicKey())).toBe(
      true,
    );

    freighter.signTransaction.mockImplementation(async (xdr: string) => {
      const tx = TransactionBuilder.fromXDR(xdr, STELLAR.passphrase) as Transaction;
      const swapped = new TransactionBuilder(new Account(tx.source, "99"), {
        fee: tx.fee,
        networkPassphrase: STELLAR.passphrase,
      })
        .addOperation(Operation.payment({ destination: anchor, asset: testnetUsdc(), amount: "5000" }))
        .setTimeout(60)
        .build();
      swapped.sign(user);
      return { signedTxXdr: swapped.toXDR(), signerAddress: user.publicKey() };
    });
    await expect(payFromWallet(signer, payout, null, STELLAR.horizon, f)).rejects.toThrow("changed the transaction");
  });
});
