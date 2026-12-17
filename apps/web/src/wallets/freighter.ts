// Freighter, the Stellar Development Foundation's browser wallet, as a signer.
import { getNetworkDetails, requestAccess, signTransaction } from "@stellar/freighter-api";
import { TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import type { TxSigner } from "@cashout/core/src/anchor";
import { STELLAR } from "@cashout/core/src/constants";
import { UserError } from "../userError";

export class WalletError extends UserError {}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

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
  const access = await accessOnce();
  if (access.error || !access.address) throw new WalletError("Freighter did not share an account");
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
      for (const s of signed.signatures) tx.signatures.push(s);
    },
  };
}
