// On load: finishes a burn a closed tab left behind, then reads the USDC waiting on this device's account.
import { devicePublicKey, indexedDbStore, type KeyStore } from "./deviceKey";
import { resumeBurn, type FlowDeps } from "./flow";
import { localBurnStore } from "./pendingBurn";
import { requestMint } from "./relayer";
import { usdcBalance } from "./stellarPay";

type Deps = Pick<FlowDeps, "burns" | "requestMint" | "usdcHeld" | "sleep"> & { keys: KeyStore };

const live = (): Deps => ({
  burns: localBurnStore(),
  requestMint: (q) => requestMint(q),
  usdcHeld: (a) => usdcBalance(a),
  sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  keys: indexedDbStore(),
});

/** USDC waiting on the device account, after finishing any unminted burn. */
export async function waitingUsdc(onResume?: () => void, deps: Deps = live()): Promise<number> {
  let resumed = false;
  if (deps.burns?.load()) {
    onResume?.();
    resumed = !!(await resumeBurn(deps).catch(() => undefined));
  }
  const account = await devicePublicKey(deps.keys).catch(() => undefined);
  if (!account) return 0;
  for (let i = 0; ; i++) {
    const held = await deps.usdcHeld(account).catch(() => 0);
    if (held > 0 || !resumed || i >= 10) return held;
    await deps.sleep(3_000);
  }
}

/** Reads the waiting USDC after a payout that spent `used` of `before`, until Horizon shows the spend. */
export async function waitingAfter(
  before: number,
  used: number,
  read: () => Promise<number>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((ok) => setTimeout(ok, ms)),
): Promise<number> {
  for (let i = 0; ; i++) {
    const left = await read();
    if (used <= 0 || left < before || i >= 5) return left;
    await sleep(1_000);
  }
}
