import { TEST_PAYOUT_CAP, TEST_RATES } from "@cashout/core/src/testRates";
import { ANCHOR_DOMAIN } from "./services/config";

// Rates are fixed reference rates, not live quotes. anchor is the SEP-24 home domain, if the route uses one.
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
  /** The anchor is someone else's and sets its own fee. */
  externalFee?: boolean;
  /** No provider on testnet, so the anchor records the payout without sending money. */
  simulated?: boolean;
};

const OWN = "PinkBunny test anchor (SEP-24)";
const route = (r: Omit<Route, "testRate" | "testCap">): Route => ({
  ...r,
  testRate: TEST_RATES[r.currency],
  testCap: TEST_PAYOUT_CAP[r.currency],
});

export const ROUTES: Route[] = [
  route({ id: "ngn-bank", label: "Nigerian bank", currency: "NGN", rail: "Bank", via: OWN, anchor: ANCHOR_DOMAIN }),
  route({
    id: "ghs-momo",
    label: "Ghana mobile money",
    currency: "GHS",
    rail: "Mobile money",
    via: OWN,
    anchor: ANCHOR_DOMAIN,
    simulated: true,
  }),
  route({
    id: "try-bank",
    label: "Turkish bank (FAST)",
    currency: "TRY",
    rail: "Bank",
    via: OWN,
    anchor: ANCHOR_DOMAIN,
    simulated: true,
  }),
  route({
    id: "usd-bank",
    label: "US bank transfer",
    currency: "USD",
    rail: "Bank",
    via: "Stellar test anchor (SEP-24)",
    anchor: "testanchor.stellar.org",
    externalFee: true,
  }),
  route({
    id: "ngn-p2p",
    label: "Nigerian bank via P2P",
    currency: "NGN",
    rail: "Bank",
    via: "On-chain escrow with a liquidity provider",
    anchor: ANCHOR_DOMAIN,
    p2p: true,
  }),
];
export { FEE_BPS } from "@cashout/core/src/testRates";
