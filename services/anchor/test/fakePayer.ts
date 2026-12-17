import type { Payer } from "../src/payout.js";

/** Records each refund that lands. `failNext` makes submits throw after the payment landed, like a timeout. */
export function fakePayer() {
  const sent: string[] = [];
  const onLedger = new Set<string>();
  let n = 0;
  let failNext = 0;
  const payer: Payer = {
    async build(to, amount) {
      n++;
      return { hash: `h${n}`, xdr: `${to}:${amount}:${n}`, expires: Number.MAX_SAFE_INTEGER };
    },
    async submit(xdr) {
      const hash = `h${xdr.split(":")[2]}`;
      if (!onLedger.has(hash)) {
        onLedger.add(hash);
        sent.push(xdr.split(":").slice(0, 2).join(":"));
      }
      if (failNext > 0) {
        failNext--;
        throw new Error("timeout");
      }
    },
    async landed(hash) {
      return onLedger.has(hash) ? "ok" : "missing";
    },
  };
  return { payer, sent, failNext: (k = 1) => (failNext = k) };
}
