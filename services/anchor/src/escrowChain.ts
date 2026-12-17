// Reads the P2P escrow over Soroban RPC and signs mark_paid as the LP.
import {
  Account,
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { checkEscrowCall } from "@cashout/core/src/escrow";
import type { ChainOrder, EscrowChain } from "./p2p.js";
import type { ChainState } from "./store.js";

const STATES = new Set<ChainState>(["Locked", "Paid", "Released", "Refunded"]);
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export function rpcEscrow(server: rpc.Server, contract: string, lp: Keypair, passphrase: string): EscrowChain {
  const lps = new Set([lp.publicKey()]);
  const call = (source: Account, op: xdr.Operation) =>
    new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: passphrase })
      .addOperation(op)
      .setTimeout(120)
      .build();

  // Signed by the LP key, which also pays the fee.
  const invoke = async (fn: string, id: bigint) => {
    const op = Operation.invokeContractFunction({ contract, function: fn, args: [nativeToScVal(id, { type: "u64" })] });
    const tx = await server.prepareTransaction(call(await server.getAccount(lp.publicKey()), op));
    tx.sign(lp);
    const sent = await server.sendTransaction(tx);
    if (sent.status === "ERROR") throw new Error(`${fn} was not accepted`);
    for (let i = 0; i < 15; i++) {
      await sleep(1500);
      const r = await server.getTransaction(sent.hash);
      if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return sent.hash;
      if (r.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`${fn} failed`);
    }
    throw new Error(`${fn} not confirmed`);
  };

  return {
    contract,
    lp: lp.publicKey(),

    async openedOrder(hash) {
      const r = await server.getTransaction(hash);
      if (r.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return "pending";
      if (r.status !== rpc.Api.GetTransactionStatus.SUCCESS || !r.returnValue) return null;
      const env = TransactionBuilder.fromXDR(r.envelopeXdr, passphrase);
      const inner = env instanceof FeeBumpTransaction ? env.innerTransaction : env;
      try {
        if (checkEscrowCall(inner, { contract, lps, sponsor: lp.publicKey() }).fn !== "open") return null;
      } catch {
        return null;
      }
      return BigInt(scValToNative(r.returnValue) as bigint | number);
    },

    async order(id) {
      const op = Operation.invokeContractFunction({
        contract,
        function: "order",
        args: [nativeToScVal(id, { type: "u64" })],
      });
      const sim = await server.simulateTransaction(call(new Account(lp.publicKey(), "0"), op));
      if (rpc.Api.isSimulationError(sim) || !sim.result) return null;
      const o = scValToNative(sim.result.retval) as Record<string, unknown>;
      const state = (Array.isArray(o.state) ? o.state[0] : o.state) as ChainState;
      if (!STATES.has(state)) throw new Error("unknown order state");
      return {
        user: String(o.user),
        lp: String(o.lp),
        amount: BigInt(o.amount as bigint),
        payoutRef: Buffer.from(o.payout_ref as Uint8Array).toString("hex"),
        deadline: Number(o.deadline),
        state,
      } satisfies ChainOrder;
    },

    markPaid: (id) => invoke("mark_paid", id),
    refund: (id) => invoke("refund", id),
  };
}
