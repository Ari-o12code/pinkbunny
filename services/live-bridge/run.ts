// Live run: Solana devnet USDC to a Stellar testnet account via CCTP.
import { Connection, Keypair as SolKeypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { Keypair } from "@stellar/stellar-sdk";
import {
  DOMAIN,
  SOLANA,
  STELLAR,
  buildDepositForBurnWithHook,
  associatedTokenAddress,
  checkAttestedMessage,
  contractToBytes32,
  encodeForwarderHookData,
  fetchBridgeFees,
  guardBurn,
  planBridge,
  pollAttestation,
  tokenBalance,
  units6ToString,
  usdcToUnits6,
} from "@cashout/core";
import { mintAndForward, postStatus, prepareRecipient, summary } from "./stellarLeg";

const AMOUNT = usdcToUnits6(process.env.AMOUNT ?? "1");
const CAP = usdcToUnits6("5");
const WAIT_MIN = Number(process.env.WAIT_MINUTES ?? "60");
// Keys from env if set, else throwaway keys kept in memory only.
const log = (s: string) => console.log(`[live] ${s}`);

const env = (n: string) => process.env[n]?.trim() || undefined;
const sponsor = env("STELLAR_SPONSOR_SECRET") ? Keypair.fromSecret(env("STELLAR_SPONSOR_SECRET")!) : Keypair.random();
const user = env("STELLAR_USER_SECRET") ? Keypair.fromSecret(env("STELLAR_USER_SECRET")!) : Keypair.random();
const sol = env("SOLANA_OWNER_SECRET")
  ? await SolKeypair.fromSecretKey(Uint8Array.from(JSON.parse(env("SOLANA_OWNER_SECRET")!)))
  : await SolKeypair.generate();

const conn = new Connection(SOLANA.rpc, "confirmed");

async function main() {
  log(`sponsor ${sponsor.publicKey()}  user ${user.publicKey()}  solana ${sol.publicKey.toBase58()}`);

  const trust = await prepareRecipient(sponsor, user, log);

  // L3: Solana side has devnet SOL and USDC.
  const ata = await associatedTokenAddress(new PublicKey(SOLANA.usdcMint), sol.publicKey);
  let solBal = Number(await conn.getBalance(sol.publicKey));
  if (solBal < 0.05e9) {
    try {
      const s = await conn.requestAirdrop(sol.publicKey, 1e9);
      await conn.confirmTransaction(s, "confirmed");
      solBal = Number(await conn.getBalance(sol.publicKey));
    } catch (e) {
      log(`devnet SOL airdrop refused: ${e instanceof Error ? e.message.slice(0, 120) : e}`);
    }
  }
  const usdcOf = () => tokenBalance(conn, ata);
  let usdc = await usdcOf();
  log(`L3 solana devnet: ${solBal / 1e9} SOL, ${units6ToString(usdc)} USDC`);
  if (solBal < 0.01e9 || usdc < AMOUNT) {
    const need = `devnet SOL and at least ${units6ToString(AMOUNT)} devnet USDC to ${sol.publicKey.toBase58()}`;
    summary(`### Waiting for funding\nSend ${need} within ${WAIT_MIN} minutes.\n`);
    await postStatus(`Fund ${sol.publicKey.toBase58()}: 0.01 SOL, ${units6ToString(AMOUNT)} USDC (devnet)`, log);
    const until = Date.now() + WAIT_MIN * 60_000;
    while (Date.now() < until && (solBal < 0.01e9 || usdc < AMOUNT)) {
      log(`waiting for funding: send ${need}`);
      await new Promise((r) => setTimeout(r, 30_000));
      solBal = Number(await conn.getBalance(sol.publicKey));
      usdc = await usdcOf();
    }
    if (solBal < 0.01e9 || usdc < AMOUNT) {
      log(`not funded within ${WAIT_MIN} minutes`);
      process.exit(2);
    }
    log(`L3 funded: ${solBal / 1e9} SOL, ${units6ToString(usdc)} USDC`);
  }

  // L4: guarded burn, fast when Circle quotes it.
  const plan = planBridge(await fetchBridgeFees().catch(() => null), DOMAIN.solana, AMOUNT);
  log(`${plan.fast ? `fast transfer, max fee ${units6ToString(plan.maxFee)} USDC` : "standard transfer"}`);
  const eventData = await SolKeypair.generate();
  const fwd = contractToBytes32(STELLAR.cctpForwarder);
  const ix = await buildDepositForBurnWithHook(sol.publicKey, eventData.publicKey, {
    amount: AMOUNT,
    destinationDomain: DOMAIN.stellar,
    mintRecipient: fwd,
    destinationCaller: fwd,
    maxFee: plan.maxFee,
    minFinalityThreshold: plan.finality,
    hookData: encodeForwarderHookData(user.publicKey()),
  });
  guardBurn(ix, { expectedRecipient: user.publicKey(), recipientHasTrustline: trust, maxAmount: CAP });
  const sig = await sendAndConfirmTransaction(conn, new Transaction().add(ix), [sol, eventData]);
  log(`L4 burn sent ${sig}`);
  const burned = Date.now();

  // L5: attestation, then check it is the message we meant.
  const att = await pollAttestation({ sourceDomain: DOMAIN.solana, txHash: sig, onWait: (w) => log(`waiting: ${w}`) });
  const chk = checkAttestedMessage(att.message, { recipient: user.publicKey(), amount: AMOUNT });
  if (!chk.ok) throw new Error(`L5 attested message mismatch: ${chk.problems.join("; ")}`);
  const secs = Math.round((Date.now() - burned) / 1000);
  log(
    `L5 attestation complete and matches after ${secs}s, Circle fee ${units6ToString(chk.parsed.burn.feeExecuted)} USDC`,
  );
  summary(`Solana attested after ${secs}s, Circle fee ${units6ToString(chk.parsed.burn.feeExecuted)} USDC\n`);

  // L6: mint_and_forward, signed by the sponsor; user balance must rise.
  await mintAndForward(sponsor, user, att, log);
}

main().catch((e) => {
  console.error(`[live] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
