// Server-side time limits, so a stalled dependency fails fast and names itself in the logs.
export class DeadlineError extends Error {}

export function deadline<T>(work: Promise<T>, ms: number, label: string, onLate?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => {
      console.error(`timed out: ${label} after ${ms}ms`);
      onLate?.();
      fail(new DeadlineError(`${label} timed out`));
    }, ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The same object, but every method that returns a promise gives up after its limit, calling onLate if given. */
export function withDeadlines<T extends object>(
  target: T,
  ms: number,
  label: string,
  limits: Partial<Record<keyof T & string, number>> = {},
  onLate?: () => void,
): T {
  return new Proxy(target, {
    get(t, key) {
      const v: unknown = Reflect.get(t, key, t);
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        const out: unknown = v.apply(t, args);
        if (!(out instanceof Promise)) return out;
        const name = String(key);
        return deadline(out, limits[name as keyof T & string] ?? ms, `${label}.${name}`, onLate);
      };
    },
  });
}
