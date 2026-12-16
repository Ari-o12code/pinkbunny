// Testnet and devnet only. All values are public addresses.
import { Networks } from "@stellar/stellar-sdk";

export const DOMAIN = { solana: 5, stellar: 27, baseSepolia: 6 } as const;

// Every string below is a public program, contract or account address, not a secret.
export const SOLANA = {
  rpc: "https://api.devnet.solana.com",
  messageTransmitterV2: "CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC",
  messengerMinterV2: "CCTPV2vPZJS2u2BBsUoscuikbYjnpFmbFsvVuJdgUMQe",
  // Devnet USDC, the default in Circle's own V2 example.
  usdcMint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
  usdcDecimals: 6,
} as const;

export const STELLAR = {
  rpc: "https://soroban-testnet.stellar.org",
  horizon: "https://horizon-testnet.stellar.org",
  passphrase: Networks.TESTNET,
  messengerMinter: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
  messageTransmitter: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY",
  cctpForwarder: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
  usdcContract: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  usdcDecimals: 7,
  // Classic issuer; Asset.contractId(TESTNET) of USDC:this issuer == usdcContract (unit-tested).
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
} as const;

export const IRIS_SANDBOX = "https://iris-api-sandbox.circle.com";

// Standard (finalized) transfer: no fee taken by Circle.
export const FINALITY_STANDARD = 2000;
