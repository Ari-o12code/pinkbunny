// testRate values are demo placeholders, not market rates.
export type Route = {
  id: string;
  label: string;
  currency: string;
  rail: string;
  via: string;
  testRate: number;
};
export const ROUTES: Route[] = [
  {
    id: "sdf-usd",
    label: "US bank transfer",
    currency: "USD",
    rail: "Bank",
    via: "Stellar test anchor (SEP-24)",
    testRate: 1,
  },
  {
    id: "seev-ghs",
    label: "Ghana mobile money",
    currency: "GHS",
    rail: "Mobile money",
    via: "SeevCash test anchor (SEP-6)",
    testRate: 15.2,
  },
  {
    id: "tr-try",
    label: "Turkish bank (FAST)",
    currency: "TRY",
    rail: "Bank",
    via: "TR mock anchor (SEP-6)",
    testRate: 41.8,
  },
  {
    id: "p2p-ngn",
    label: "Nigerian bank via P2P",
    currency: "NGN",
    rail: "Bank",
    via: "On-chain escrow with a liquidity provider",
    testRate: 1530,
  },
];
export const FEE_BPS = 50; // 0.5%, matches the escrow contract's test setting
