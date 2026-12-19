import { TEST_PAYOUT_CAP, TEST_RATES } from "@cashout/core/src/testRates";
import { ANCHOR_DOMAIN } from "./services/config";

// Rates are fixed reference rates, not live quotes. anchor is the SEP-24 home domain, if the route uses one.
// via is plain wording for people; the technical detail lives in PAYOUT_DETAIL.
export type Route = {
  id: string;
  label: string;
  currency: string;
  rail: "Bank" | "Mobile money";
  via: string;
  anchor?: string;
  testRate: number;
  /** Most a test payout sends, in the payout currency. */
  testCap?: number;
  /** Paid by a liquidity provider against an on-chain escrow, not through SEP-24. */
  p2p?: boolean;
  /** No provider on testnet, so the anchor records the payout without sending money. */
  simulated?: boolean;
};

const BANK = "Paid to your bank";
const route = (r: Omit<Route, "testRate" | "testCap">): Route => ({
  ...r,
  testRate: TEST_RATES[r.currency],
  testCap: TEST_PAYOUT_CAP[r.currency],
});

export const ROUTES: Route[] = [
  route({ id: "ngn-bank", label: "Nigerian bank", currency: "NGN", rail: "Bank", via: BANK, anchor: ANCHOR_DOMAIN }),
  route({
    id: "ghs-momo",
    label: "Ghana mobile money",
    currency: "GHS",
    rail: "Mobile money",
    via: "Paid to your mobile money",
    anchor: ANCHOR_DOMAIN,
    simulated: true,
  }),
  route({
    id: "try-bank",
    label: "Turkish bank",
    currency: "TRY",
    rail: "Bank",
    via: BANK,
    anchor: ANCHOR_DOMAIN,
    simulated: true,
  }),
  route({
    id: "usd-bank",
    label: "US bank transfer",
    currency: "USD",
    rail: "Bank",
    via: BANK,
    anchor: ANCHOR_DOMAIN,
    simulated: true,
  }),
  route({
    id: "ngn-p2p",
    label: "Nigerian bank via a trader",
    currency: "NGN",
    rail: "Bank",
    via: "Paid by a local trader. Your USDC stays locked until they pay.",
    anchor: ANCHOR_DOMAIN,
    p2p: true,
  }),
];
/** How payouts work, for anyone who wants the technical detail. */
export const PAYOUT_DETAIL =
  "Payouts run through PinkBunny's own Stellar anchor (SEP-24). Naira payouts are real Paystack test transfers. Cedi, lira and dollar payouts are simulated on testnet. The trader route holds your USDC in an escrow contract on Stellar until the trader pays.";
export { FEE_BPS } from "@cashout/core/src/testRates";
