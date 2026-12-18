// Freighter, the Stellar Development Foundation's browser wallet, as a signer.
import { getNetworkDetails, isConnected, requestAccess, signTransaction } from "@stellar/freighter-api";
import { TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import type { TxSigner } from "@cashout/core/src/anchor";
import { STELLAR } from "@cashout/core/src/constants";
import { UserError } from "../userError";

export class WalletError extends UserError {}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const ASK_WAIT_MS = 120_000;
export const NO_FREIGHTER = "Freighter isn't installed in this browser. Add it, then try again";

const within = <T>(p: Promise<T>, ms: number, late: string) =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new WalletError(late)), ms))]);

const onTestnet = async () => {
  const net = await getNetworkDetails();
  if (net.networkPassphrase !== STELLAR.passphrase)
    throw new WalletError("Freighter is on another network. Switch it to Testnet, then try again");
};

let asking: ReturnType<typeof requestAccess> | undefined;

// A second tap while Freighter's prompt is open joins that prompt.
function accessOnce() {
  asking ??= requestAccess().finally(() => (asking = undefined));
  return asking;
}

export async function connectFreighter(): Promise<TxSigner> {
  // Freighter's connect prompt never answers when the extension is missing, so check first.
  if (!(await isConnected()).isConnected) throw new WalletError(NO_FREIGHTER);
  const access = await within(accessOnce(), ASK_WAIT_MS, "Freighter didn't answer. Open it, then try again");
  if (access.error || !access.address)
    throw new WalletError("Freighter didn't connect. Try again and approve in Freighter");
  await onTestnet();
  const address = access.address;
  return {
    publicKey: () => address,
    async signTx(tx: Transaction) {
      await onTestnet();
      const r = await signTransaction(tx.toXDR(), { networkPassphrase: STELLAR.passphrase, address });
      if (r.error || !r.signedTxXdr) throw new WalletError("Freighter did not sign");
      const signed = TransactionBuilder.fromXDR(r.signedTxXdr, STELLAR.passphrase) as Transaction;
      if (!sameBytes(signed.hash(), tx.hash())) throw new WalletError("Freighter changed the transaction");
      // Freighter returns every signature, including ones the transaction already had, like an anchor's.
      const had = new Set(tx.signatures.map((s) => s.toXDR("base64")));
      for (const s of signed.signatures) if (!had.has(s.toXDR("base64"))) tx.signatures.push(s);
    },
  };
}
