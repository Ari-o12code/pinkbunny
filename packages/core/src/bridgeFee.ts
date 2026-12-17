// Circle CCTP V2 Fast Transfer: fee lookup and the plan each burn uses.
import { DOMAIN, FINALITY_FAST, FINALITY_STANDARD, IRIS_SANDBOX } from "./constants.js";

/** Fast fee per source domain in hundredths of a basis point, plus Circle's remaining fast allowance in USDC. */
export interface BridgeFees {
  allowance: number;
  fast: Partial<Record<number, number>>;
}

export interface BridgePlan {
  fast: boolean;
  /** USDC base units Circle may keep. Zero on a standard transfer. */
  maxFee: bigint;
  finality: number;
}

export const STANDARD_PLAN: BridgePlan = { fast: false, maxFee: 0n, finality: FINALITY_STANDARD };

/** Fee in USDC base units, rounded up so the burn always meets Circle's minimum. */
export const fastFeeUnits = (amount: bigint, hundredthBps: number) =>
  (amount * BigInt(hundredthBps) + 999_999n) / 1_000_000n;

/** Fast when Circle quotes a fee for this source and the allowance covers the amount, else standard. */
export function planBridge(fees: BridgeFees | null | undefined, domain: number, amount: bigint): BridgePlan {
  const rate = fees?.fast[domain];
  if (rate === undefined || amount <= 0n || fees!.allowance * 1e6 < Number(amount)) return STANDARD_PLAN;
  return { fast: true, maxFee: fastFeeUnits(amount, rate), finality: FINALITY_FAST };
}

/** Smallest burn whose fast fee still leaves `net` for the recipient. */
export function grossForNet(net: bigint, hundredthBps: number): bigint {
  let gross = net + fastFeeUnits(net, hundredthBps);
  while (gross - fastFeeUnits(gross, hundredthBps) < net) gross += 1n;
  return gross;
}

/** Keeps the fee planned at quote time unless Circle now asks more, then falls back to standard. */
export function confirmPlan(planned: BridgePlan, now: BridgePlan): BridgePlan {
  return planned.fast && now.fast && now.maxFee <= planned.maxFee ? planned : STANDARD_PLAN;
}

/** Shared by the EVM and Solana guards: a known finality and a fee of at most 1%. */
export function checkFeeTerms(amount: bigint, maxFee: bigint, finality: number, fail: (m: string) => never) {
  if (finality !== FINALITY_FAST && finality !== FINALITY_STANDARD) fail(`unexpected finality ${finality}`);
  if (finality === FINALITY_STANDARD && maxFee !== 0n) fail("standard transfer with a fee");
  if (maxFee * 100n > amount) fail("maxFee over 1% of the amount");
}

type Fetch = typeof fetch;
const SOURCE_DOMAINS = [DOMAIN.solana, DOMAIN.baseSepolia, DOMAIN.ethereumSepolia];

/** Reads Circle's fast fees into Stellar and the fast allowance. Sources Circle quotes no fast fee for stay standard. */
export async function fetchBridgeFees(f: Fetch = fetch, base = IRIS_SANDBOX): Promise<BridgeFees> {
  const get = async (path: string) => {
    const r = await f(`${base}${path}`);
    if (!r.ok) throw new Error(`iris ${r.status}`);
    return r.json() as Promise<unknown>;
  };
  const [allowance, ...rows] = await Promise.all([
    get("/v2/fastBurn/USDC/allowance"),
    ...SOURCE_DOMAINS.map((d) => get(`/v2/burn/USDC/fees/${d}/${DOMAIN.stellar}`)),
  ]);
  const fast: BridgeFees["fast"] = {};
  rows.forEach((row, i) => {
    const tier = Array.isArray(row)
      ? (row as { finalityThreshold?: number; minimumFee?: number }[]).find(
          (t) => t.finalityThreshold === FINALITY_FAST,
        )
      : undefined;
    const fee = tier?.minimumFee;
    if (typeof fee === "number" && Number.isFinite(fee) && fee >= 0 && fee <= 100)
      fast[SOURCE_DOMAINS[i]] = Math.round(fee * 100);
  });
  const a = (allowance as { allowance?: unknown }).allowance;
  return { allowance: typeof a === "number" && Number.isFinite(a) ? a : 0, fast };
}
