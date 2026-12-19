// Varial (formerly Freighter), the Stellar Development Foundation's browser wallet, as a signer.
import { getNetworkDetails, isConnected, requestAccess, signTransaction } from "@stellar/varial-sdk";
import { TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import type { TxSigner } from "@cashout/core/src/anchor";
import { STELLAR } from "@cashout/core/src/constants";
import { addWalletSignatures } from "@cashout/core/src/signatures";
import { UserError } from "../userError";

export class WalletError extends UserError {}

const ASK_WAIT_MS = 120_000;
export const NO_VARIAL = "Varial isn't installed in this browser. Add it, then try again";

const within = <T>(p: Promise<T>, ms: number, late: string) =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new WalletError(late)), ms))]);

const onTestnet = async () => {
  const net = await getNetworkDetails();
  if (net.networkPassphrase !== STELLAR.passphrase)
    throw new WalletError("Varial is on another network. Switch it to Testnet, then try again");
};

let asking: ReturnType<typeof requestAccess> | undefined;

// A second tap while Varial's prompt is open joins that prompt.
function accessOnce() {
  asking ??= requestAccess().finally(() => (asking = undefined));
  return asking;
}

export async function connectVarial(): Promise<TxSigner> {
  // Varial's connect prompt never answers when the extension is missing, so check first.
  if (!(await isConnected()).isConnected) throw new WalletError(NO_VARIAL);
  const access = await within(accessOnce(), ASK_WAIT_MS, "Varial didn't answer. Open it, then try again");
  if (access.error || !access.address) throw new WalletError("Varial didn't connect. Try again and approve in Varial");
  await onTestnet();
  const address = access.address;
  return {
    publicKey: () => address,
    async signTx(tx: Transaction) {
      await onTestnet();
      const r = await signTransaction(tx.toXDR(), { networkPassphrase: STELLAR.passphrase, address });
      if (r.error || !r.signedTxXdr) throw new WalletError("Varial did not sign");
      const signed = TransactionBuilder.fromXDR(r.signedTxXdr, STELLAR.passphrase) as Transaction;
      if (!addWalletSignatures(tx, signed)) throw new WalletError("Varial changed the transaction");
    },
  };
}
