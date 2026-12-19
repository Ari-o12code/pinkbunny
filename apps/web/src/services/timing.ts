export type StageTimes = Partial<Record<string, number>>;

export interface Timing {
  /** Burn sent on the source chain to USDC minted on Stellar. */
  toStellar?: number;
  /** Burn or Stellar payment sent to the payout or the merchant receiving it. */
  total: number;
}

/** Times the money's own path, leaving out the payout form and the user's wallet approval. */
export function transferTiming(times: StageTimes, end: number): Timing | null {
  const start = times.bridge ?? times.pay ?? times.lock;
  if (start === undefined) return null;
  const minted = times.bridge === undefined ? undefined : (times.pay ?? times.lock ?? end);
  return {
    toStellar: minted === undefined ? undefined : minted - start,
    total: (times.confirm ?? end) - start,
  };
}

export function formatDuration(ms: number) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m} min ${rest} s` : `${m} min`;
}

/** The speeding bunny shows for CCTP Fast, and for sends that never cross chains, which are fast by nature. */
export const ranFast = (cctpFast: boolean, kind: "bridge" | "native" | "held") => cctpFast || kind !== "bridge";
