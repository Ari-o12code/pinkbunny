// Live run: Solana devnet USDC to a Stellar testnet account via CCTP.
import { Connection, Keypair as SolKeypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Account, Horizon, Keypair, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import {
  DOMAIN,
  FINALITY_STANDARD,
  SOLANA,
  STELLAR,
  buildDepositForBurnWithHook,
  buildSponsoredAccountTx,
  checkAttestedMessage,
  contractToBytes32,
  encodeForwarderHookData,
  guardBurn,
  mintAndForwardOp,
  pollAttestation,
  units6ToString,
  usdcToUnits6,
} from "@cashout/core";

const AMOUNT = usdcToUnits6(process.env.AMOUNT ?? "1");
const CAP = usdcToUnits6("5");
const WAIT_MIN = Number(process.env.WAIT_MINUTES ?? "60");
// Keys from env if set, else throwaway keys kept in memory only.
const log = (s: string) => console.log(`[live] ${s}`);

// On Actions, logs appear only after the job ends, so the funding address also goes out as a commit status.
async function postStatus(description: string) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = process.env;
  if (!token || !repo || !sha) return;
  const r = await fetch(`https://api.github.com/repos/${repo}/statuses/${sha}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    body: JSON.stringify({ state: "pending", context: "live-bridge/funding", description: description.slice(0, 140) }),
  });
  if (!r.ok) log(`status not posted: ${r.status}`);
}
const env = (n: string) => process.env[n]?.trim() || undefined;
const sponsor = env("STELLAR_SPONSOR_SECRET") ? Keypair.fromSecret(env("STELLAR_SPONSOR_SECRET")!) : Keypair.random();
const user = env("STELLAR_USER_SECRET") ? Keypair.fromSecret(env("STELLAR_USER_SECRET")!) : Keypair.random();
const sol = env("SOLANA_OWNER_SECRET")
  ? SolKeypair.fromSecretKey(Uint8Array.from(JSON.parse(env("SOLANA_OWNER_SECRET")!)))
  : SolKeypair.generate();

const horizon = new Horizon.Server(STELLAR.horizon);
const soroban = new rpc.Server(STELLAR.rpc);
const conn = new Connection(SOLANA.rpc, "confirmed");

async function hasUsdcTrustline(g: string) {
  try {
    const a = await horizon.loadAccount(g);
    return a.balances.some((b: any) => b.asset_code === "USDC" && b.asset_issuer === STELLAR.usdcIssuer);
  } catch {
    return false;
  }
}

async function main() {
  log(`sponsor ${sponsor.publicKey()}  user ${user.publicKey()}  solana ${sol.publicKey.toBase58()}`);

  // L1: sponsor funded on testnet.
  try {
    await horizon.loadAccount(sponsor.publicKey());
  } catch {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${sponsor.publicKey()}`);
    if (!r.ok) throw new Error(`friendbot ${r.status}`);
  }
  log("L1 sponsor funded");

  // L2: hidden user account with 0 XLM and a USDC trustline, reserves sponsored.
  if (!(await hasUsdcTrustline(user.publicKey()))) {
    const tx = buildSponsoredAccountTx({
      sponsor: new Account(sponsor.publicKey(), (await horizon.loadAccount(sponsor.publicKey())).sequence),
      newAccount: user.publicKey(),
    });
    tx.sign(sponsor, user);
    await horizon.submitTransaction(tx);
  }
  const trust = await hasUsdcTrustline(user.publicKey());
  if (!trust) throw new Error("L2 failed: no trustline after sponsorship");
  log("L2 hidden account ready, user holds 0 XLM, USDC trustline present");

  // L3: Solana side has devnet SOL and USDC.
  const ata = getAssociatedTokenAddressSync(new PublicKey(SOLANA.usdcMint), sol.publicKey);
  let solBal = await conn.getBalance(sol.publicKey);
  if (solBal < 0.05e9) {
    try {
      const s = await conn.requestAirdrop(sol.publicKey, 1e9);
      await conn.confirmTransaction(s, "confirmed");
      solBal = await conn.getBalance(sol.publicKey);
    } catch (e) {
      log(`devnet SOL airdrop refused: ${e instanceof Error ? e.message.slice(0, 120) : e}`);
    }
  }
  const usdcOf = async () => {
    try {
      return (await getAccount(conn, ata)).amount;
    } catch {
      return 0n;
    }
  };
  let usdc = await usdcOf();
  log(`L3 solana devnet: ${solBal / 1e9} SOL, ${units6ToString(usdc)} USDC`);
  if (solBal < 0.01e9 || usdc < AMOUNT) {
    const need = `devnet SOL and at least ${units6ToString(AMOUNT)} devnet USDC to ${sol.publicKey.toBase58()}`;
    if (process.env.GITHUB_STEP_SUMMARY) {
      const { appendFileSync } = await import("node:fs");
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### Waiting for funding\nSend ${need} within ${WAIT_MIN} minutes.\n`,
      );
    }
    await postStatus(`Fund ${sol.publicKey.toBase58()}: 0.01 SOL, ${units6ToString(AMOUNT)} USDC (devnet)`);
    const until = Date.now() + WAIT_MIN * 60_000;
    while (Date.now() < until && (solBal < 0.01e9 || usdc < AMOUNT)) {
      log(`waiting for funding: send ${need}`);
      await new Promise((r) => setTimeout(r, 30_000));
      solBal = await conn.getBalance(sol.publicKey);
      usdc = await usdcOf();
    }
    if (solBal < 0.01e9 || usdc < AMOUNT) {
      log(`not funded within ${WAIT_MIN} minutes`);
      process.exit(2);
    }
    log(`L3 funded: ${solBal / 1e9} SOL, ${units6ToString(usdc)} USDC`);
  }

  // L4: guarded burn.
  const eventData = SolKeypair.generate();
  const fwd = contractToBytes32(STELLAR.cctpForwarder);
  const ix = buildDepositForBurnWithHook(sol.publicKey, eventData.publicKey, {
    amount: AMOUNT,
    destinationDomain: DOMAIN.stellar,
    mintRecipient: fwd,
    destinationCaller: fwd,
    maxFee: 0n,
    minFinalityThreshold: FINALITY_STANDARD,
    hookData: encodeForwarderHookData(user.publicKey()),
  });
  guardBurn(ix, { expectedRecipient: user.publicKey(), recipientHasTrustline: trust, maxAmount: CAP });
  const sig = await sendAndConfirmTransaction(conn, new Transaction().add(ix), [sol, eventData]);
  log(`L4 burn sent ${sig}`);

  // L5: attestation, then check it is the message we meant.
  const att = await pollAttestation({ sourceDomain: DOMAIN.solana, txHash: sig, onWait: (w) => log(`waiting: ${w}`) });
  const chk = checkAttestedMessage(att.message, { recipient: user.publicKey(), amount: AMOUNT });
  if (!chk.ok) throw new Error(`L5 attested message mismatch: ${chk.problems.join("; ")}`);
  log("L5 attestation complete and matches");

  // L6: mint_and_forward, signed by the sponsor; user balance must rise.
  const before = await usdcBalance(user.publicKey());
  const acct = await soroban.getAccount(sponsor.publicKey());
  const tx = new TransactionBuilder(acct, { fee: "10000000", networkPassphrase: STELLAR.passphrase })
    .addOperation(mintAndForwardOp(att.message, att.attestation))
    .setTimeout(120)
    .build();
  const prepared = await soroban.prepareTransaction(tx);
  prepared.sign(sponsor);
  const sent = await soroban.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error("L6 send failed");
  let got = await soroban.getTransaction(sent.hash);
  for (let i = 0; got.status === "NOT_FOUND" && i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    got = await soroban.getTransaction(sent.hash);
  }
  if (got.status !== "SUCCESS") throw new Error(`L6 mint_and_forward ${got.status}`);
  const after = await usdcBalance(user.publicKey());
  log(`L6 minted: user USDC ${before} -> ${after}  stellar tx ${sent.hash}`);
}

async function usdcBalance(g: string) {
  const a = await horizon.loadAccount(g);
  return (
    (a.balances.find((b: any) => b.asset_code === "USDC" && b.asset_issuer === STELLAR.usdcIssuer) as any)?.balance ??
    "0"
  );
}

main().catch((e) => {
  console.error(`[live] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
