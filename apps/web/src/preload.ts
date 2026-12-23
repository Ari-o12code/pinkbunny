// Loads every module the pay paths import, once the page is idle, so a tab opened before a deploy can still pay.
const MODULES = [
  () => import("./services/live"),
  () => import("./services/anchor"),
  () => import("./services/relayer"),
  () => import("./services/stellarPay"),
  () => import("./services/deviceKey"),
  () => import("./services/pendingBurn"),
  () => import("./services/waiting"),
  () => import("./services/recipients"),
  () => import("./wallets/pick"),
  () => import("./wallets/solana"),
  () => import("./wallets/evm"),
  () => import("./wallets/varial"),
  () => import("@stellar/varial-sdk"),
  () => import("@cashout/core/src/p2pClient"),
];

export function preloadPayPaths(win: Window = window, modules = MODULES) {
  const run = () => {
    for (const load of modules) load().catch(() => undefined);
  };
  const idle = () => {
    if (typeof win.requestIdleCallback === "function") win.requestIdleCallback(run, { timeout: 10_000 });
    else win.setTimeout(run, 2000);
  };
  if (win.document.readyState === "complete") idle();
  else win.addEventListener("load", idle, { once: true });
}
