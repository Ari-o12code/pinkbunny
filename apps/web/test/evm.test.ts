import { describe, expect, it } from "vitest";
import { decodeFunctionData, type EIP1193Provider, type Hex } from "viem";
import { Keypair } from "@stellar/stellar-sdk";
import { EVM } from "@cashout/core/src/constants";
import { EVM_ABI } from "@cashout/core/src/evmBurn";
import { decodeForwarderHookData } from "@cashout/core/src/hookData";
import { fromHex } from "@cashout/core/src/bytes32";
import { connectEvm } from "../src/wallets/evm";

const USER = "0x00000000000000000000000000000000000000aa";

function fakeWallet(allowance: bigint, startChain = 1, refuseSwitch = false) {
  let chainId = startChain;
  const sent: { to: Hex; data: Hex }[] = [];
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts":
          return [USER];
        case "eth_chainId":
          return `0x${chainId.toString(16)}`;
        case "wallet_switchEthereumChain":
          if (refuseSwitch) throw Object.assign(new Error("User rejected"), { code: 4001 });
          chainId = parseInt((params![0] as { chainId: string }).chainId, 16);
          return null;
        case "wallet_addEthereumChain":
          throw Object.assign(new Error("User rejected"), { code: 4001 });
        case "eth_call":
          return `0x${allowance.toString(16).padStart(64, "0")}`;
        case "eth_sendTransaction": {
          const tx = params![0] as { to: Hex; data: Hex };
          sent.push({ to: tx.to, data: tx.data });
          return `0x${String(sent.length).padStart(64, "0")}`;
        }
        case "eth_blockNumber":
          return "0x10";
        case "eth_getTransactionReceipt":
          return {
            status: "0x1",
            blockNumber: "0x10",
            transactionHash: (params as Hex[])[0],
            logs: [],
            blockHash: `0x${"1".repeat(64)}`,
            cumulativeGasUsed: "0x1",
            gasUsed: "0x1",
            effectiveGasPrice: "0x1",
            from: USER,
            to: USER,
            transactionIndex: "0x0",
            type: "0x2",
            logsBloom: `0x${"0".repeat(512)}`,
            contractAddress: null,
          };
        case "eth_getTransactionByHash":
          return { hash: (params as Hex[])[0], blockNumber: "0x10" };
        default:
          throw new Error(`unexpected ${method}`);
      }
    },
  } as unknown as EIP1193Provider;
  const moveTo = (id: number, refuse: boolean) => ((chainId = id), (refuseSwitch = refuse));
  return { provider, sent, chain: () => chainId, moveTo };
}

// A wallet with a connect prompt already open, as Rabby and MetaMask report it.
function busyWallet() {
  const base = fakeWallet(0n, 84532);
  let checks = 0;
  let asks = 0;
  const provider = {
    request: async (a: { method: string; params?: unknown[] }) => {
      if (a.method === "eth_accounts") return ++checks > 2 ? [USER] : [];
      if (a.method === "eth_requestAccounts") {
        asks++;
        throw Object.assign(new Error("Already processing connect. Please wait."), { code: -32002 });
      }
      return base.provider.request(a as never);
    },
  } as unknown as EIP1193Provider;
  return { provider, asks: () => asks };
}

describe("EVM wallet", () => {
  const recipient = Keypair.random().publicKey();

  it("waits for a connect prompt already open instead of failing", async () => {
    const w = busyWallet();
    const [a, b] = await Promise.all([connectEvm("baseSepolia", w.provider), connectEvm("baseSepolia", w.provider)]);
    expect(a.address).toBe(USER);
    expect(b.address).toBe(USER);
    expect(w.asks()).toBe(1);
  });

  it("switches to Base Sepolia, approves, then burns to the user's Stellar account", async () => {
    const w = fakeWallet(0n);
    const wallet = await connectEvm("baseSepolia", w.provider);
    expect(w.chain()).toBe(84532);
    const hash = await wallet.burn(2_000_000n, recipient);
    expect(w.sent.map((s) => s.to.toLowerCase())).toEqual([
      EVM.baseSepolia.usdc.toLowerCase(),
      EVM.baseSepolia.messengerV2.toLowerCase(),
    ]);
    const { args } = decodeFunctionData({ abi: EVM_ABI, data: w.sent[1].data });
    expect(args[0]).toBe(2_000_000n);
    expect(decodeForwarderHookData(fromHex(args[7] as string)).recipient).toBe(recipient);
    expect(hash).toBe(`0x${"2".padStart(64, "0")}`);
  });

  it("skips the approval when the allowance already covers the amount", async () => {
    const w = fakeWallet(5_000_000n, 11155111);
    await (await connectEvm("ethereumSepolia", w.provider)).burn(2_000_000n, recipient);
    expect(w.sent).toHaveLength(1);
  });

  it("refuses a wallet that stays on mainnet", async () => {
    const w = fakeWallet(0n, 1, true);
    await expect(connectEvm("baseSepolia", w.provider)).rejects.toThrow("Switch it to Base Sepolia");
    expect(w.sent).toHaveLength(0);
  });

  it("sends nothing if the wallet moves to mainnet after connecting", async () => {
    const w = fakeWallet(5_000_000n);
    const wallet = await connectEvm("ethereumSepolia", w.provider);
    w.moveTo(1, true);
    await expect(wallet.burn(2_000_000n, recipient)).rejects.toThrow("Switch it to Sepolia");
    expect(w.sent).toHaveLength(0);
  });

  it("switches back to testnet before sending when the wallet allows it", async () => {
    const w = fakeWallet(5_000_000n);
    const wallet = await connectEvm("ethereumSepolia", w.provider);
    w.moveTo(1, false);
    await wallet.burn(2_000_000n, recipient);
    expect(w.chain()).toBe(11155111);
    expect(w.sent).toHaveLength(1);
  });
});
