// The real dependencies for the cash-out flow, loaded only when someone starts one.
import type { EvmChain } from "@cashout/core/src/constants";
import type { FlowDeps } from "./flow";

const EVM_CHAIN: Record<string, EvmChain> = { base: "baseSepolia", ethereum: "ethereumSepolia" };

export async function liveDeps(): Promise<FlowDeps> {
  const [anchor, device, relayer, pay, freighter] = await Promise.all([
    import("./anchor"),
    import("./deviceKey"),
    import("./relayer"),
    import("./stellarPay"),
    import("../wallets/freighter"),
  ]);
  return {
    async sourceWallet(chain) {
      if (chain === "solana") return (await import("../wallets/solana")).connectSolana();
      const evm = EVM_CHAIN[chain];
      if (!evm) throw new Error(`Unknown source chain ${chain}`);
      return (await import("../wallets/evm")).connectEvm(evm);
    },
    deviceSigner: () => device.deviceSigner(device.indexedDbStore()),
    stellarWallet: freighter.connectFreighter,
    openAccount: (s) => relayer.openAccount(s),
    startWithdrawal: anchor.startWithdrawal,
    requestMint: (q) => relayer.requestMint(q),
    payAnchor: (s, p) => relayer.payAnchor(s, p),
    async payFromWallet(s, p) {
      const enough = (await pay.usdcBalance(s.publicKey())) >= Number(p.amount);
      return pay.payFromWallet(s, p, enough ? null : await pay.quoteXlm(p.amount));
    },
    sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  };
}
