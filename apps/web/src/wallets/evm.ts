// Browser EVM wallets (EIP-1193) for the Base Sepolia and Ethereum Sepolia burns.
import { createPublicClient, createWalletClient, custom, parseAbi, type EIP1193Provider, type Hex } from "viem";
import { baseSepolia, sepolia } from "viem/chains";
import { EVM, type EvmChain } from "@cashout/core/src/constants";
import { buildEvmBurn, guardEvmBurn } from "@cashout/core/src/evmBurn";
import { STANDARD_PLAN, type BridgePlan } from "@cashout/core/src/bridgeFee";
import { WalletError } from "./freighter";

const CHAINS = { baseSepolia, ethereumSepolia: sepolia } as const;
const ERC20 = parseAbi(["function allowance(address owner, address spender) view returns (uint256)"]);

export interface EvmWallet {
  address: Hex;
  /** Approves if needed, then burns. Returns the burn transaction hash for Circle and the relayer. */
  burn(amount: bigint, stellarRecipient: string, plan?: BridgePlan): Promise<Hex>;
}

export async function connectEvm(chainKey: EvmChain, provider?: EIP1193Provider): Promise<EvmWallet> {
  const eth = provider ?? (globalThis as { ethereum?: EIP1193Provider }).ethereum;
  if (!eth) throw new WalletError("No browser wallet found");
  const chain = CHAINS[chainKey];
  const wallet = createWalletClient({ chain, transport: custom(eth) });
  const reader = createPublicClient({ chain, transport: custom(eth) });
  const [address] = await wallet.requestAddresses();
  if (!address) throw new WalletError("The wallet did not share an account");
  // Runs before every transaction, since the user can change network after connecting.
  const onTestnet = async () => {
    if ((await wallet.getChainId()) === chain.id) return;
    try {
      await wallet.switchChain({ id: chain.id });
    } catch {
      await wallet.addChain({ chain }).catch(() => undefined);
    }
    if ((await wallet.getChainId()) !== chain.id)
      throw new WalletError(`Your wallet is on another network. Switch it to ${chain.name}, then try again`);
  };
  await onTestnet();
  const c = EVM[chainKey];
  return {
    address,
    async burn(amount, recipient, plan = STANDARD_PLAN) {
      const [approve, deposit] = buildEvmBurn({ chain: chainKey, amount, recipient, plan });
      guardEvmBurn(chainKey, deposit, recipient, amount);
      const allowed = await reader.readContract({
        address: c.usdc,
        abi: ERC20,
        functionName: "allowance",
        args: [address, c.messengerV2],
      });
      if (allowed < amount) {
        await onTestnet();
        const h = await wallet.sendTransaction({ account: address, chain, ...approve });
        const r = await reader.waitForTransactionReceipt({ hash: h });
        if (r.status !== "success") throw new WalletError("USDC approval failed");
      }
      await onTestnet();
      const hash = await wallet.sendTransaction({ account: address, chain, ...deposit });
      const r = await reader.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new WalletError("The burn failed");
      return hash;
    },
  };
}
