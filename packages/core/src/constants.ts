// Testnet and devnet only. All values are public addresses.
import { Networks } from "@stellar/stellar-sdk";

export const DOMAIN = { ethereumSepolia: 0, solana: 5, baseSepolia: 6, stellar: 27 } as const;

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

// CCTP V2 contracts share one address on every EVM testnet.
const EVM_CCTP = {
  messengerV2: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
  messageTransmitterV2: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
} as const;

export const EVM = {
  baseSepolia: {
    ...EVM_CCTP,
    chainId: 84532,
    domain: DOMAIN.baseSepolia,
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  },
  ethereumSepolia: {
    ...EVM_CCTP,
    chainId: 11155111,
    domain: DOMAIN.ethereumSepolia,
    usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  },
} as const;

export type EvmChain = keyof typeof EVM;

export const IRIS_SANDBOX = "https://iris-api-sandbox.circle.com";

// Standard (finalized) transfer: no fee taken by Circle.
export const FINALITY_STANDARD = 2000;
// Fast transfer: Circle attests before finality for a small fee.
export const FINALITY_FAST = 1000;
