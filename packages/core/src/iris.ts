// Polls Circle's Iris sandbox for the attested message of a burn.
import { IRIS_SANDBOX } from "./constants.js";

export interface IrisMessage {
  message: string;
  attestation: string;
  status: string;
  eventNonce?: string;
}

export async function pollAttestation(opts: {
  sourceDomain: number;
  txHash: string;
  base?: string;
  intervalMs?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onWait?: (why: string) => void;
}): Promise<IrisMessage> {
  const f = opts.fetchFn ?? fetch;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const url = `${opts.base ?? IRIS_SANDBOX}/v2/messages/${opts.sourceDomain}?transactionHash=${encodeURIComponent(opts.txHash)}`;
  const deadline = Date.now() + (opts.timeoutMs ?? 30 * 60_000);
  for (;;) {
    let why = "";
    try {
      const r = await f(url);
      if (r.ok) {
        const d = (await r.json()) as { messages?: IrisMessage[]; error?: string };
        const m = d.messages?.[0];
        if (m && m.status === "complete" && m.attestation && m.attestation !== "PENDING") return m;
        why = m ? `status ${m.status}` : (d.error ?? "no message yet");
      } else if (r.status === 404) why = "not indexed yet";
      else if (r.status === 429) why = "rate limited";
      else why = `HTTP ${r.status}`;
    } catch (e) {
      why = e instanceof Error ? e.message : String(e);
    }
    opts.onWait?.(why);
    if (Date.now() > deadline) throw new Error(`attestation timed out (${why})`);
    await sleep(opts.intervalMs ?? 5000);
  }
}
