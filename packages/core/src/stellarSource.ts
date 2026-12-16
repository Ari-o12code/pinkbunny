// Stellar wallet as the source: no bridge. XLM is swapped to exactly the USDC needed, in one operation.
import { Asset, Operation, type xdr } from "@stellar/stellar-sdk";
import { testnetUsdc } from "./sponsor.js";

export interface XlmToUsdcInput {
  account: string; // the user's own G... account
  usdcAmount: string; // exact USDC to end up with, 7 decimals max
  maxXlm: string; // most XLM the user agreed to spend
  path?: Asset[]; // from Horizon strict-receive paths; empty means the direct XLM/USDC book
  destination?: string; // who receives the USDC; the user's own account by default
}

export function xlmToUsdcOp({
  account,
  usdcAmount,
  maxXlm,
  path = [],
  destination = account,
}: XlmToUsdcInput): xdr.Operation {
  if (!(Number(usdcAmount) > 0)) throw new Error("usdcAmount must be positive");
  if (!(Number(maxXlm) > 0)) throw new Error("maxXlm must be positive");
  return Operation.pathPaymentStrictReceive({
    source: account,
    sendAsset: Asset.native(),
    sendMax: maxXlm,
    destination,
    destAsset: testnetUsdc(),
    destAmount: usdcAmount,
    path,
  });
}
