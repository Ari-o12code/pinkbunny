/** Counts requests per key in a fixed window. Hosted limiters keep the count in the database. */
export interface Limiter {
  allow(key: string): boolean | Promise<boolean>;
}
export type LimiterFactory = (name: string, max: number, windowMs: number) => Limiter;

// Fixed-window counter per key, in this process only.
export class RateLimiter implements Limiter {
  private hits = new Map<string, { start: number; n: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now = () => Date.now(),
  ) {}

  allow(key: string): boolean {
    const t = this.now();
    const h = this.hits.get(key);
    if (!h || t - h.start >= this.windowMs) {
      this.hits.set(key, { start: t, n: 1 });
      return true;
    }
    h.n++;
    return h.n <= this.max;
  }
}

export const memoryLimiters: LimiterFactory = (_name, max, windowMs) => new RateLimiter(max, windowMs);
