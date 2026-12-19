export interface StepView<T> {
  key: T;
  state: "done" | "now" | "";
}

/** Folds consecutive stages that share a step into one, so the list stays short. */
export function steps<S, T>(stages: S[], at: number, stepOf: (s: S) => T): StepView<T>[] {
  const out: { key: T; first: number; last: number }[] = [];
  stages.forEach((s, i) => {
    const key = stepOf(s);
    const prev = out.at(-1);
    if (prev && prev.key === key) prev.last = i;
    else out.push({ key, first: i, last: i });
  });
  return out.map(({ key, first, last }) => ({ key, state: at > last ? "done" : at >= first ? "now" : "" }));
}

/** Connecting folds into the next step, since the top button already does it. */
export const cashOutStep = (id: string) =>
  ({ connect: "details", account: "details", bridge: "send", pay: "payout", confirm: "payout" })[id] ?? id;

export const checkoutStep = (id: string, next: string) => (id === "connect" ? next : id === "bridge" ? "send" : id);
