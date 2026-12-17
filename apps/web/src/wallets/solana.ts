// Solana wallets (Phantom, Solflare, Backpack) through the Wallet Standard, for the devnet CCTP burn.
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { guardBurn } from "@cashout/core/src/burnGuard";
import { DOMAIN, SOLANA, STELLAR } from "@cashout/core/src/constants";
import { STANDARD_PLAN, type BridgePlan } from "@cashout/core/src/bridgeFee";
import { contractToBytes32 } from "@cashout/core/src/bytes32";
import { encodeForwarderHookData } from "@cashout/core/src/hookData";
import { buildDepositForBurnWithHook } from "@cashout/core/src/solanaBurn";
import { associatedTokenAddress, tokenBalance } from "@cashout/core/src/solanaToken";
import { WalletError } from "./freighter";
import { lowGas, lowUsdc } from "./shortfall";

const CHAIN = "solana:devnet";
// Fee plus rent for the burn's event account, with room to spare.
const BURN_LAMPORTS = 5_000_000;

interface StandardAccount {
  address: string;
  publicKey: Uint8Array;
  chains: readonly string[];
}
export interface StandardWallet {
  name: string;
  chains: readonly string[];
  features: {
    "standard:connect"?: { connect(): Promise<{ accounts: readonly StandardAccount[] }> };
    "solana:signTransaction"?: {
      signTransaction(
        ...inputs: { account: StandardAccount; transaction: Uint8Array; chain?: string }[]
      ): Promise<readonly { signedTransaction: Uint8Array }[]>;
    };
  };
}

/** Wallets that announce themselves through the Wallet Standard events. */
export function standardWallets(target: EventTarget = window): StandardWallet[] {
  const found: StandardWallet[] = [];
  const api = { register: (...ws: StandardWallet[]) => (found.push(...ws), () => undefined) };
  target.addEventListener("wallet-standard:register-wallet", (e) =>
    (e as CustomEvent<(a: typeof api) => void>).detail(api),
  );
  target.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  return found;
}

const usable = (w: StandardWallet) =>
  w.chains.includes(CHAIN) && !!w.features["standard:connect"] && !!w.features["solana:signTransaction"];

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

// Polls instead of subscribing, so no websocket is needed and the page CSP stays https only.
async function confirmed(conn: Connection, sig: string, lastValidBlockHeight: bigint, pause = 2000) {
  for (;;) {
    const { value } = await conn.getSignatureStatus(sig);
    if (value?.err) throw new WalletError("The burn failed on Solana");
    if (value?.confirmationStatus === "confirmed" || value?.confirmationStatus === "finalized") return;
    if ((await conn.getBlockHeight()) > lastValidBlockHeight)
      throw new WalletError("The burn expired before it landed");
    await new Promise((ok) => setTimeout(ok, pause));
  }
}

const connecting = new WeakMap<StandardWallet, Promise<{ accounts: readonly StandardAccount[] }>>();

// A second tap while the wallet's prompt is open joins that prompt instead of opening another.
function connectOnce(wallet: StandardWallet) {
  const open = connecting.get(wallet);
  if (open) return open;
  const ask = wallet.features["standard:connect"]!.connect().finally(() => connecting.delete(wallet));
  connecting.set(wallet, ask);
  return ask;
}

export interface SolanaWallet {
  name: string;
  address: string;
  burn(amount: bigint, stellarRecipient: string, plan?: BridgePlan): Promise<string>;
  /** Why the wallet cannot send `amount`, or null when it can. */
  shortfall(amount: bigint): Promise<string | null>;
}

export async function connectSolana(
  wallets: StandardWallet[] = standardWallets(),
  conn = new Connection(SOLANA.rpc, "confirmed"),
): Promise<SolanaWallet> {
  const options = wallets.filter(usable);
  const wallet = options.find((w) => w.name === "Phantom") ?? options[0];
  if (!wallet) throw new WalletError("No Solana wallet found. Install Phantom and turn on its testnet mode");
  const { accounts } = await connectOnce(wallet);
  const account = accounts.find((a) => a.chains.includes(CHAIN)) ?? accounts[0];
  if (!account) throw new WalletError(`${wallet.name} did not share an account`);
  const owner = new PublicKey(account.address);
  const sign = wallet.features["solana:signTransaction"]!;
  const usdcHeld = async () => tokenBalance(conn, await associatedTokenAddress(new PublicKey(SOLANA.usdcMint), owner));

  return {
    name: wallet.name,
    address: account.address,
    async shortfall(amount) {
      const [usdc, sol] = await Promise.all([usdcHeld(), conn.getBalance(owner)]);
      return lowUsdc(usdc, amount, "Solana devnet") ?? (sol < BURN_LAMPORTS ? lowGas("SOL", "Solana devnet") : null);
    },
    async burn(amount, recipient, plan = STANDARD_PLAN) {
      if ((await usdcHeld()) < amount) throw new WalletError("Not enough devnet USDC in this wallet");
      const eventData = await Keypair.generate();
      const forwarder = contractToBytes32(STELLAR.cctpForwarder);
      const ix = await buildDepositForBurnWithHook(owner, eventData.publicKey, {
        amount,
        destinationDomain: DOMAIN.stellar,
        mintRecipient: forwarder,
        destinationCaller: forwarder,
        maxFee: plan.maxFee,
        minFinalityThreshold: plan.finality,
        hookData: encodeForwarderHookData(recipient),
      });
      guardBurn(ix, { expectedRecipient: recipient, recipientHasTrustline: true });
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash();
      const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(ix);
      await tx.partialSign(eventData);
      const message = tx.serializeMessage();
      const [out] = await sign.signTransaction({
        account,
        chain: CHAIN,
        transaction: await tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
      });
      const signed = Transaction.from(out.signedTransaction);
      if (!sameBytes(signed.serializeMessage(), message))
        throw new WalletError(`${wallet.name} changed the transaction`);
      if (!(await signed.verifySignatures())) throw new WalletError(`${wallet.name} did not sign`);
      const sig = await conn.sendRawTransaction(out.signedTransaction);
      await confirmed(conn, sig, lastValidBlockHeight);
      return sig;
    },
  };
}
