import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { decodeFunctionData, encodeFunctionData } from "viem";
import {
  DOMAIN,
  FINALITY_FAST,
  planBridge,
  EVM,
  EVM_ABI,
  EvmBurnGuardError,
  STELLAR,
  buildEvmBurn,
  contractToBytes32,
  guardEvmBurn,
  toHex,
  usdcToUnits6,
} from "../src/index.js";

const user = Keypair.random().publicKey();
const amount = usdcToUnits6("2");
const fwd = `0x${toHex(contractToBytes32(STELLAR.cctpForwarder))}`;

describe("EVM burn", () => {
  it.each(["baseSepolia", "ethereumSepolia"] as const)("builds approve then burn on %s", (chain) => {
    const [approve, burn] = buildEvmBurn({ chain, amount, recipient: user });
    expect(approve.to).toBe(EVM[chain].usdc);
    expect(decodeFunctionData({ abi: EVM_ABI, data: approve.data }).args).toEqual([EVM[chain].messengerV2, amount]);
    expect(burn.to).toBe(EVM[chain].messengerV2);
    const { args } = decodeFunctionData({ abi: EVM_ABI, data: burn.data });
    expect(args?.slice(0, 6)).toEqual([amount, DOMAIN.stellar, fwd, EVM[chain].usdc, fwd, 0n]);
    expect(() => guardEvmBurn(chain, burn, user)).not.toThrow();
  });

  it("uses Circle's testnet domains", () => {
    expect(EVM.ethereumSepolia.domain).toBe(0);
    expect(EVM.baseSepolia.domain).toBe(6);
  });

  it("guard rejects a burn built for another chain", () => {
    const [, burn] = buildEvmBurn({ chain: "baseSepolia", amount, recipient: user });
    expect(() => guardEvmBurn("ethereumSepolia", burn, user)).toThrow(EvmBurnGuardError);
  });

  it("guard rejects the wrong recipient, cap or fee", () => {
    const [, burn] = buildEvmBurn({ chain: "baseSepolia", amount, recipient: user });
    expect(() => guardEvmBurn("baseSepolia", burn, Keypair.random().publicKey())).toThrow(/recipient/);
    expect(() => guardEvmBurn("baseSepolia", burn, user, 1n)).toThrow(/cap/);
    const greedy = { fast: true, maxFee: amount, finality: FINALITY_FAST };
    const [, g] = buildEvmBurn({ chain: "baseSepolia", amount, recipient: user, plan: greedy });
    expect(() => guardEvmBurn("baseSepolia", g, user)).toThrow(/maxFee/);
    const fast = planBridge({ allowance: 1000, fast: { 6: 130 } }, 6, amount);
    const [, f] = buildEvmBurn({ chain: "baseSepolia", amount, recipient: user, plan: fast });
    expect(() => guardEvmBurn("baseSepolia", f, user)).not.toThrow();
    const { args } = decodeFunctionData({ abi: EVM_ABI, data: f.data });
    expect(args?.[5]).toBe(fast.maxFee);
    expect(args?.[6]).toBe(FINALITY_FAST);
  });

  it("guard rejects a mint to an address other than the forwarder", () => {
    const [, burn] = buildEvmBurn({ chain: "baseSepolia", amount, recipient: user });
    const { args } = decodeFunctionData({ abi: EVM_ABI, data: burn.data });
    const a: unknown[] = [...(args ?? [])];
    a[2] = `0x${"11".repeat(32)}`;
    const data = encodeFunctionData({ abi: EVM_ABI, functionName: "depositForBurnWithHook", args: a as never });
    expect(() => guardEvmBurn("baseSepolia", { to: burn.to, data }, user)).toThrow(/mintRecipient/);
  });
});
