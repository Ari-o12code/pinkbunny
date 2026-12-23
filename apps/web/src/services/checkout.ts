// Pays a merchant in USDC on Stellar from any supported chain. The merchant's account receives it directly.
import type { TxSigner } from "@cashout/core/src/anchor";
import { units6ToString } from "@cashout/core/src/amount";
import { STANDARD_PLAN, grossForNet, planBridge, type BridgeFees } from "@cashout/core/src/bridgeFee";
import { SOURCE_DOMAIN, bridgeNote, toUnits6, type BridgeWallet } from "./flow";
import { UserError } from "../userError";
import { shortfallError } from "../wallets/shortfall";
import type { Payout } from "./memo";

export type CheckoutStage = "connect" | "send" | "bridge" | "pay";

export interface CheckoutDeps {
  sourceWallet(chain: string): Promise<BridgeWallet>;
  stellarWallet(): Promise<TxSigner>;
  requestMint(q: {
    source_domain: number;
    tx_hash: string;
    recipient: string;
  }): Promise<{ hash: string; amount: string } | null>;
  payFromWallet(s: TxSigner, p: Payout): Promise<string>;
  bridgeFees(): Promise<BridgeFees | null>;
  acceptsUsdc(account: string): Promise<boolean>;
  stellarShortfall?(s: TxSigner, amount: string): Promise<string | null>;
}

export interface CheckoutOrder {
  chain: { id: string; kind: "bridge" | "native" };
  merchant: string;
  amount: string;
  /** Text memo on Stellar wallet payments. Bridged payments are matched by their transaction. */
  reference: string;
}

/** What the payer burns so the merchant still receives the full price after Circle's fast fee. */
export function checkoutBurn(fees: BridgeFees | null, chainId: string, price: bigint) {
  const domain = SOURCE_DOMAIN[chainId];
  const rate = fees?.fast[domain];
  if (rate === undefined) return { gross: price, plan: STANDARD_PLAN };
  const gross = grossForNet(price, rate);
  const plan = planBridge(fees, domain, gross);
  return plan.fast ? { gross, plan } : { gross: price, plan };
}

export const checkoutStages = (kind: "bridge" | "native"): CheckoutStage[] =>
  kind === "native" ? ["connect", "pay"] : ["connect", "send", "bridge"];

export async function runCheckout(
  q: CheckoutOrder,
  deps: CheckoutDeps,
  on: { stage(id: CheckoutStage): void; note(text: string): void; bridged?(fast: boolean): void },
): Promise<{ hash: string; received: string }> {
  // Checked first, so no USDC leaves the source chain for an account that cannot take it.
  if (!(await deps.acceptsUsdc(q.merchant))) throw new UserError("This merchant can't receive USDC on Stellar yet");
  on.stage("connect");
  if (q.chain.kind === "native") {
    const signer = await deps.stellarWallet();
    const short = await deps.stellarShortfall?.(signer, q.amount).catch(() => null);
    if (short) throw shortfallError(short);
    on.stage("pay");
    const payout: Payout = { destination: q.merchant, amount: q.amount, memo: q.reference, memoType: "text" };
    return { hash: await deps.payFromWallet(signer, payout), received: q.amount };
  }
  const source = await deps.sourceWallet(q.chain.id);
  on.stage("send");
  const { gross, plan } = checkoutBurn(await deps.bridgeFees().catch(() => null), q.chain.id, toUnits6(q.amount));
  const short = await source.shortfall?.(gross).catch(() => null);
  if (short) throw shortfallError(short);
  const burnTx = await source.burn(gross, q.merchant, plan);
  on.stage("bridge");
  on.bridged?.(plan.fast);
  on.note(bridgeNote(plan, q.chain.id));
  const minted = await deps.requestMint({
    source_domain: SOURCE_DOMAIN[q.chain.id],
    tx_hash: burnTx,
    recipient: q.merchant,
  });
  if (!minted) throw new UserError("This payment was already sent.");
  return { hash: minted.hash, received: units6ToString(BigInt(minted.amount)) };
}
