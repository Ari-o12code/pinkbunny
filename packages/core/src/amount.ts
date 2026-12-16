// All amounts are integer base units. CCTP carries 6 decimals; Stellar USDC has 7.
export function usdcToUnits6(usdc: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(usdc.trim());
  if (!m) throw new Error(`bad USDC amount: ${usdc}`);
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
}
export const units6ToStellar7 = (u: bigint) => u * 10n;
export function units6ToString(u: bigint): string {
  const s = u.toString().padStart(7, "0");
  return `${s.slice(0, -6)}.${s.slice(-6)}`;
}
