// Finishes or unwinds transfers that stopped partway, so none needs a person to step in.
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";
import { settleP2p, type EscrowChain } from "./p2p.js";
import { refund, settleFailed, type Payer } from "./payout.js";
import type { Rail } from "./rails.js";
import type { Store } from "./store.js";

// Long enough for a standard Circle transfer plus the payment.
export const UNPAID_TTL_MS = 2 * 60 * 60_000;

/** Classic USDC payments from the distribution account. */
export function horizonPayer(horizon: Horizon.Server, key: Keypair, passphrase = STELLAR.passphrase): Payer {
  const usdc = new Asset("USDC", STELLAR.usdcIssuer);
  return {
    async build(to, amount, memo) {
      const tx = new TransactionBuilder(await horizon.loadAccount(key.publicKey()), {
        fee: BASE_FEE,
        networkPassphrase: passphrase,
      })
        .addOperation(Operation.payment({ destination: to, asset: usdc, amount }))
        .addMemo(Memo.text(memo))
        .setTimeout(60)
        .build();
      tx.sign(key);
      return {
        hash: Buffer.from(tx.hash()).toString("hex"),
        xdr: tx.toXDR(),
        expires: Number(tx.timeBounds?.maxTime ?? 0),
      };
    },
    async submit(xdr) {
      await horizon.submitTransaction(TransactionBuilder.fromXDR(xdr, passphrase));
    },
    async landed(hash) {
      try {
        return (await horizon.transactions().transaction(hash).call()).successful ? "ok" : "failed";
      } catch (e) {
        return (e as { response?: { status?: number } }).response?.status === 404 ? "missing" : "unknown";
      }
    },
  };
}

export interface RecoverDeps {
  store: Store;
  rail: Rail;
  send?: Payer;
  chain?: EscrowChain;
  now?: () => number;
}

export interface Recovered {
  expired: number;
  refunds: number;
  payouts: number;
  p2p: number;
}

export async function recover(d: RecoverDeps): Promise<Recovered> {
  const now = d.now ?? (() => Date.now());
  const out: Recovered = { expired: 0, refunds: 0, payouts: 0, p2p: 0 };
  out.expired = await d.store.expireBefore(new Date(now() - UNPAID_TTL_MS).toISOString());

  for (const r of await d.store.openRefunds()) {
    const tx = await refund(d.store, d.send, r, true, now);
    if (!tx) continue;
    out.refunds++;
    const w = r.withdrawalId ? await d.store.get(r.withdrawalId) : undefined;
    if (w?.status === "error" && w.stellarTxId === r.paymentTx)
      await d.store.put({ ...w, status: "refunded", refundTx: tx });
  }

  for (const w of await d.store.failedPayouts()) {
    const next = await settleFailed(d.store, w, d.rail, d.send, now);
    if (next.status !== w.status) out.payouts++;
  }

  if (d.chain?.refund) {
    for (let w of await d.store.openP2p()) {
      try {
        w = await settleP2p(w, { store: d.store, rail: d.rail, chain: d.chain, now });
        const o = await d.chain.order(BigInt(w.p2p!.orderId!));
        if (o?.state !== "Locked" || o.deadline >= now() / 1000) continue;
        const tx = await d.chain.refund(BigInt(w.p2p!.orderId!));
        await d.store.put({ ...w, status: "refunded", refundTx: tx, p2p: { ...w.p2p!, chain: "Refunded" } });
        out.p2p++;
      } catch (e) {
        console.error(`p2p recover ${w.id} failed: ${(e as Error).message}`);
      }
    }
  }
  return out;
}
