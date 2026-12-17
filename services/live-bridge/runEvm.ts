// Live run: Base Sepolia or Ethereum Sepolia USDC to a Stellar testnet account via CCTP.
import { Keypair } from "@stellar/stellar-sdk";
import { createPublicClient, createWalletClient, http, parseAbi, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia, sepolia } from "viem/chains";
import {
  EVM,
  buildEvmBurn,
  checkAttestedMessage,
  fetchBridgeFees,
  guardEvmBurn,
  planBridge,
  pollAttestation,
  units6ToString,
  usdcToUnits6,
  type EvmChain,
} from "@cashout/core";
import { mintAndForward, postStatus, prepareRecipient, summary } from "./stellarLeg";

const CHAINS = { baseSepolia, ethereumSepolia: sepolia } as const;
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const MIN_GAS = 2_000_000_000_000_000n; // 0.002 ETH covers approve and burn on either testnet.
const CAP = usdcToUnits6("5");

const env = (n: string) => process.env[n]?.trim() || undefined;
const AMOUNT = usdcToUnits6(env("AMOUNT") ?? "1");
const WAIT_MIN = Number(env("WAIT_MINUTES") ?? "60");
const sources = (env("SOURCES") ?? "baseSepolia,ethereumSepolia").split(",").map((s) => s.trim()) as EvmChain[];
const key = (env("EVM_OWNER_SECRET") as Hex | undefined) ?? generatePrivateKey();
const owner = privateKeyToAccount(key);
const sponsor = env("STELLAR_SPONSOR_SECRET") ? Keypair.fromSecret(env("STELLAR_SPONSOR_SECRET")!) : Keypair.random();
const user = env("STELLAR_USER_SECRET") ? Keypair.fromSecret(env("STELLAR_USER_SECRET")!) : Keypair.random();
const log = (s: string) => console.log(`[evm] ${s}`);

const clients = (c: EvmChain) => ({
  reader: createPublicClient({ chain: CHAINS[c], transport: http() }),
  wallet: createWalletClient({ account: owner, chain: CHAINS[c], transport: http() }),
});

async function balances(c: EvmChain) {
  const { reader } = clients(c);
  const [gas, usdc] = await Promise.all([
    reader.getBalance({ address: owner.address }),
    reader.readContract({ address: EVM[c].usdc, abi: ERC20, functionName: "balanceOf", args: [owner.address] }),
  ]);
  return { gas, usdc };
}

const funded = async () => {
  for (const c of sources) {
    const b = await balances(c);
    if (b.gas < MIN_GAS || b.usdc < AMOUNT) return false;
  }
  return true;
};

async function waitForFunding() {
  if (await funded()) return;
  const need = `0.002 ETH and ${units6ToString(AMOUNT)} USDC on ${sources.join(" and ")} to ${owner.address}`;
  summary(`### Waiting for funding\nSend ${need} within ${WAIT_MIN} minutes.\n`);
  await postStatus(`Fund ${owner.address}: 0.002 ETH, ${units6ToString(AMOUNT)} USDC on each testnet`, log);
  const until = Date.now() + WAIT_MIN * 60_000;
  while (Date.now() < until) {
    log(`waiting for funding: send ${need}`);
    await new Promise((r) => setTimeout(r, 30_000));
    if (await funded()) return;
  }
  log(`not funded within ${WAIT_MIN} minutes`);
  process.exit(2);
}

async function bridge(c: EvmChain) {
  const { reader, wallet } = clients(c);
  const plan = planBridge(await fetchBridgeFees().catch(() => null), EVM[c].domain, AMOUNT);
  log(`${c} ${plan.fast ? `fast transfer, max fee ${units6ToString(plan.maxFee)} USDC` : "standard transfer"}`);
  const [approve, burn] = buildEvmBurn({ chain: c, amount: AMOUNT, recipient: user.publicKey(), plan });
  guardEvmBurn(c, burn, user.publicKey(), CAP);
  const a = await wallet.sendTransaction(approve);
  if ((await reader.waitForTransactionReceipt({ hash: a })).status !== "success")
    throw new Error(`${c} approve failed`);
  const hash = await wallet.sendTransaction(burn);
  if ((await reader.waitForTransactionReceipt({ hash })).status !== "success") throw new Error(`${c} burn failed`);
  log(`E4 ${c} burn sent ${hash}`);
  summary(`${c} ${plan.fast ? "fast" : "standard"} burn: \`${hash}\`\n`);
  const burned = Date.now();

  const att = await pollAttestation({
    sourceDomain: EVM[c].domain,
    txHash: hash,
    timeoutMs: 45 * 60_000,
    intervalMs: 15_000,
    onWait: (w) => log(`waiting: ${w}`),
  });
  const chk = checkAttestedMessage(att.message, {
    recipient: user.publicKey(),
    amount: AMOUNT,
    sourceDomain: EVM[c].domain,
  });
  if (!chk.ok) throw new Error(`E5 attested message mismatch: ${chk.problems.join("; ")}`);
  const secs = Math.round((Date.now() - burned) / 1000);
  const fee = units6ToString(chk.parsed.burn.feeExecuted);
  log(`E5 ${c} attestation complete and matches after ${secs}s, Circle fee ${fee} USDC`);
  summary(`${c} attested after ${secs}s, Circle fee ${fee} USDC, ${units6ToString(chk.netAmount)} USDC minted\n`);
  await mintAndForward(sponsor, user, att, log);
}

async function main() {
  log(`sponsor ${sponsor.publicKey()}  user ${user.publicKey()}  evm ${owner.address}  sources ${sources.join(",")}`);
  for (const c of sources) if (!(c in EVM)) throw new Error(`unknown source ${c}`);
  await prepareRecipient(sponsor, user, log);
  await waitForFunding();
  for (const c of sources) await bridge(c);
  log("done");
}

main().catch((e) => {
  console.error(`[evm] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
