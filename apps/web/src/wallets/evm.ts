// Browser EVM wallets (EIP-1193) for the Base Sepolia and Ethereum Sepolia burns.
import { createPublicClient, createWalletClient, custom, parseAbi, type EIP1193Provider, type Hex } from "viem";
import { baseSepolia, sepolia } from "viem/chains";
import { EVM, type EvmChain } from "@cashout/core/src/constants";
import { buildEvmBurn, guardEvmBurn } from "@cashout/core/src/evmBurn";
import { STANDARD_PLAN, type BridgePlan } from "@cashout/core/src/bridgeFee";
import { WalletError } from "./freighter";
import { lowGas, lowUsdc } from "./shortfall";

const CHAINS = { baseSepolia, ethereumSepolia: sepolia } as const;
const ERC20 = parseAbi([
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
]);
// Approval plus burn, with room to spare.
const BURN_GAS = 300_000n;
const ASK_WAIT_MS = 120_000;
export const NO_EVM =
  "No Ethereum wallet found in this browser. Add MetaMask, Rabby or Coinbase Wallet, then try again";
const asking = new WeakMap<EIP1193Provider, Promise<Hex | undefined>>();

const codeOf = (e: unknown): unknown => {
  for (let x = e, i = 0; x && i < 5; x = (x as { cause?: unknown }).cause, i++)
    if ((x as { code?: unknown }).code !== undefined) return (x as { code?: unknown }).code;
  return undefined;
};

const accounts = async (eth: EIP1193Provider) =>
  ((await eth.request({ method: "eth_accounts" }).catch(() => [])) as Hex[])[0];

/** One connect prompt per wallet. Reuses an account already shared and waits out a prompt left open. */
export async function account(eth: EIP1193Provider): Promise<Hex | undefined> {
  const known = await accounts(eth);
  if (known) return known;
  const open = asking.get(eth);
  if (open) return open;
  const ask = (async () => {
    try {
      return ((await eth.request({ method: "eth_requestAccounts" })) as Hex[])[0];
    } catch (e) {
      if (codeOf(e) !== -32002) throw e;
      for (let waited = 0; waited < ASK_WAIT_MS; waited += 1_000) {
        await new Promise((ok) => setTimeout(ok, 1_000));
        const a = await accounts(eth);
        if (a) return a;
      }
      throw new WalletError("Your wallet is already asking you to connect. Open it, approve, then try again.");
    }
  })().finally(() => asking.delete(eth));
  asking.set(eth, ask);
  return ask;
}

export interface EvmWallet {
  address: Hex;
  /** Approves if needed, then burns. Returns the burn transaction hash for Circle and the relayer. */
  burn(amount: bigint, stellarRecipient: string, plan?: BridgePlan): Promise<Hex>;
  /** Why the wallet cannot send `amount`, or null when it can. */
  shortfall(amount: bigint): Promise<string | null>;
}

export async function connectEvm(chainKey: EvmChain, provider?: EIP1193Provider): Promise<EvmWallet> {
  const eth = provider ?? (globalThis as { ethereum?: EIP1193Provider }).ethereum;
  if (!eth) throw new WalletError(NO_EVM);
  const chain = CHAINS[chainKey];
  const wallet = createWalletClient({ chain, transport: custom(eth) });
  const reader = createPublicClient({ chain, transport: custom(eth) });
  const address = await account(eth);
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
    async shortfall(amount) {
      const [usdc, eth, gasPrice] = await Promise.all([
        reader.readContract({ address: c.usdc, abi: ERC20, functionName: "balanceOf", args: [address] }),
        reader.getBalance({ address }),
        reader.getGasPrice(),
      ]);
      return lowUsdc(usdc, amount, chain.name) ?? (eth < gasPrice * BURN_GAS ? lowGas("ETH", chain.name) : null);
    },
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
