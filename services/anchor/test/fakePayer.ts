import type { Payer } from "../src/payout.js";

/**
 * Records each refund that lands. `failNext` makes submits throw after the payment landed, like a timeout.
 * `stallNext` makes a submit time out before it lands, then land late, at the next submit.
 * With `rejectRepeat`, sending a payment that already landed throws, as a used sequence number would.
 */
export function fakePayer({ rejectRepeat = false } = {}) {
  const sent: string[] = [];
  const onLedger = new Set<string>();
  let n = 0;
  let failNext = 0;
  let stallNext = 0;
  let stalled: string | undefined;
  const land = (xdr: string) => {
    onLedger.add(`h${xdr.split(":")[2]}`);
    sent.push(xdr.split(":").slice(0, 2).join(":"));
  };
  const payer: Payer = {
    async build(to, amount) {
      n++;
      return { hash: `h${n}`, xdr: `${to}:${amount}:${n}`, expires: Number.MAX_SAFE_INTEGER };
    },
    async submit(xdr) {
      if (stalled) land(stalled);
      stalled = undefined;
      if (stallNext > 0) {
        stallNext--;
        stalled = xdr;
        throw new Error("timeout");
      }
      const hash = `h${xdr.split(":")[2]}`;
      if (onLedger.has(hash)) {
        if (rejectRepeat) throw new Error("tx_bad_seq");
      } else {
        land(xdr);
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
  return { payer, sent, failNext: (k = 1) => (failNext = k), stallNext: (k = 1) => (stallNext = k) };
}
