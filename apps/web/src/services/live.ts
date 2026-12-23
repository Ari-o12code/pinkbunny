// The real dependencies for the cash-out flow, loaded only when someone starts one.
import type { EvmChain } from "@cashout/core/src/constants";
import type { CheckoutDeps } from "./checkout";
import type { FlowDeps } from "./flow";
import { RELAYER_URL } from "./config";
import { fresh } from "../staleChunk";

const EVM_CHAIN: Record<string, EvmChain> = { base: "baseSepolia", ethereum: "ethereumSepolia" };

export async function liveDeps(): Promise<FlowDeps> {
  const [anchor, device, relayer, pay, varial, p2p, burns] = await Promise.all([
    fresh(() => import("./anchor")),
    fresh(() => import("./deviceKey")),
    fresh(() => import("./relayer")),
    fresh(() => import("./stellarPay")),
    fresh(() => import("../wallets/varial")),
    fresh(() => import("@cashout/core/src/p2pClient")),
    fresh(() => import("./pendingBurn")),
  ]);
  return {
    async sourceWallet(chain) {
      const pick = await fresh(() => import("../wallets/pick"));
      if (chain === "solana")
        return (await fresh(() => import("../wallets/solana"))).connectSolana(
          undefined,
          undefined,
          pick.remembered("solana"),
        );
      const evm = EVM_CHAIN[chain];
      if (!evm) throw new Error(`Unknown source chain ${chain}`);
      return (await fresh(() => import("../wallets/evm"))).connectEvm(evm, await pick.pickedEvm());
    },
    deviceSigner: () => device.deviceSigner(device.indexedDbStore()),
    stellarWallet: varial.connectVarial,
    openAccount: (s) => relayer.openAccount(s),
    startWithdrawal: anchor.startWithdrawal,
    requestMint: (q) => relayer.requestMint(q),
    bridgeFees: () => relayer.bridgeFees(),
    payAnchor: (s, p) => relayer.payAnchor(s, p),
    async payFromWallet(s, p) {
      const enough = (await pay.usdcBalance(s.publicKey())) >= Number(p.amount);
      return pay.payFromWallet(s, p, enough ? null : await pay.quoteXlm(p.amount));
    },
    startP2p: anchor.startP2p,
    escrow: (s, policy, req) => p2p.escrowCall(s, RELAYER_URL, policy, req),
    holdUsdc: (s, amount) => pay.holdUsdc(s, amount),
    stellarShortfall: (s, amount) => pay.stellarShortfall(s.publicKey(), amount),
    usdcHeld: (a) => pay.usdcBalance(a),
    burns: burns.localBurnStore(),
    now: Date.now,
    sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  };
}

export async function liveCheckoutDeps(): Promise<CheckoutDeps> {
  const [deps, relayer, pay] = await Promise.all([
    liveDeps(),
    fresh(() => import("./relayer")),
    fresh(() => import("./stellarPay")),
  ]);
  return {
    sourceWallet: deps.sourceWallet,
    stellarWallet: deps.stellarWallet,
    payFromWallet: deps.payFromWallet,
    requestMint: (q) => relayer.requestMint(q),
    bridgeFees: deps.bridgeFees,
    acceptsUsdc: (a) => pay.acceptsUsdc(a),
    stellarShortfall: deps.stellarShortfall,
  };
}
