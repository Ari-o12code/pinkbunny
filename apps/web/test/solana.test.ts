import { describe, expect, it } from "vitest";
import { Connection, Keypair, Transaction } from "@solana/web3.js";
import { Keypair as StellarKeypair } from "@stellar/stellar-sdk";
import { connectSolana, standardWallets, type StandardWallet } from "../src/wallets/solana";

const recipient = StellarKeypair.random().publicKey();

function fakeConn(usdc = "5000000") {
  const sent: Uint8Array[] = [];
  const blockhash = Keypair.generate().then((k) => k.publicKey.toBase58());
  const conn = {
    getTokenAccountBalance: async () => ({ value: { amount: usdc } }),
    getLatestBlockhash: async () => ({ blockhash: await blockhash, lastValidBlockHeight: 100n }),
    sendRawTransaction: async (raw: Uint8Array) => (sent.push(raw), "burnsig"),
    getSignatureStatus: async () => ({ value: { confirmationStatus: "confirmed", err: null } }),
    getBlockHeight: async () => 1n,
  };
  return { sent, conn: conn as unknown as Connection };
}

async function fakeWallet(name: string, tamper?: (tx: Transaction) => void, skipSign = false) {
  const owner = await Keypair.generate();
  const account = {
    address: owner.publicKey.toBase58(),
    publicKey: owner.publicKey.toBytes(),
    chains: ["solana:devnet"],
  };
  const wallet: StandardWallet = {
    name,
    chains: ["solana:devnet"],
    features: {
      "standard:connect": { connect: async () => ({ accounts: [account] }) },
      "solana:signTransaction": {
        signTransaction: async ({ transaction }) => {
          const tx = Transaction.from(transaction);
          tamper?.(tx);
          if (!skipSign) await tx.partialSign(owner);
          return [{ signedTransaction: await tx.serialize({ requireAllSignatures: false, verifySignatures: false }) }];
        },
      },
    },
  };
  return wallet;
}

describe("Solana wallets", () => {
  it("finds wallets through the Wallet Standard events", async () => {
    const target = new EventTarget();
    const phantom = await fakeWallet("Phantom");
    target.addEventListener("wallet-standard:app-ready", (e) =>
      (e as CustomEvent<{ register(w: StandardWallet): void }>).detail.register(phantom),
    );
    expect(standardWallets(target).map((w) => w.name)).toEqual(["Phantom"]);
  });

  it("prefers Phantom and refuses when no devnet wallet is there", async () => {
    const { conn } = fakeConn();
    const w = await connectSolana([await fakeWallet("Solflare"), await fakeWallet("Phantom")], conn);
    expect(w.name).toBe("Phantom");
    const picked = await connectSolana([await fakeWallet("Solflare"), await fakeWallet("Phantom")], conn, "Solflare");
    expect(picked.name).toBe("Solflare");
    await expect(connectSolana([], conn)).rejects.toThrow(/Phantom/);
  });

  it("joins a connect prompt that is already open", async () => {
    const wallet = await fakeWallet("Phantom");
    const inner = wallet.features["standard:connect"]!.connect;
    let asks = 0;
    wallet.features["standard:connect"] = { connect: () => (asks++, inner()) };
    const { conn } = fakeConn();
    const [a, b] = await Promise.all([connectSolana([wallet], conn), connectSolana([wallet], conn)]);
    expect(a.address).toBe(b.address);
    expect(asks).toBe(1);
  });

  it("burns with both signatures and waits for confirmation", async () => {
    const { conn, sent } = fakeConn();
    const w = await connectSolana([await fakeWallet("Phantom")], conn);
    expect(await w.burn(1_000_000n, recipient)).toBe("burnsig");
    const tx = Transaction.from(sent[0]);
    expect(tx.signatures).toHaveLength(2);
    expect(await tx.verifySignatures()).toBe(true);
  });

  it("stops when the balance is short or the wallet changes or skips the transaction", async () => {
    await expect(
      (await connectSolana([await fakeWallet("Phantom")], fakeConn("10").conn)).burn(1_000_000n, recipient),
    ).rejects.toThrow(/Not enough/);
    const other = (await Keypair.generate()).publicKey.toBase58();
    const changed = await fakeWallet("Phantom", (tx) => (tx.recentBlockhash = other));
    await expect((await connectSolana([changed], fakeConn().conn)).burn(1_000_000n, recipient)).rejects.toThrow(
      /changed/,
    );
    const lazy = await fakeWallet("Phantom", undefined, true);
    await expect((await connectSolana([lazy], fakeConn().conn)).burn(1_000_000n, recipient)).rejects.toThrow(
      /did not sign/,
    );
  });
});
