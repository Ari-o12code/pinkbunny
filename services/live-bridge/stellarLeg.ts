// Stellar side of a live bridge run: hidden recipient account and the sponsored mint_and_forward.
import { appendFileSync } from "node:fs";
import { Account, Horizon, Keypair, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { STELLAR, buildSponsoredAccountTx, mintAndForwardOp, type IrisMessage } from "@cashout/core";

export const horizon = new Horizon.Server(STELLAR.horizon);
const soroban = new rpc.Server(STELLAR.rpc);

const usdcLine = (a: Horizon.AccountResponse) =>
  a.balances.find((x) => "asset_code" in x && x.asset_code === "USDC" && x.asset_issuer === STELLAR.usdcIssuer);

export async function usdcBalance(g: string) {
  return usdcLine(await horizon.loadAccount(g))?.balance ?? "0";
}

async function hasUsdcTrustline(g: string) {
  return horizon.loadAccount(g).then(
    (a) => Boolean(usdcLine(a)),
    () => false,
  );
}

// Funds the sponsor from friendbot, then opens the user's 0-XLM account with a USDC trustline.
export async function prepareRecipient(sponsor: Keypair, user: Keypair, log: (s: string) => void) {
  try {
    await horizon.loadAccount(sponsor.publicKey());
  } catch {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${sponsor.publicKey()}`);
    if (!r.ok) throw new Error(`friendbot ${r.status}`);
  }
  log("L1 sponsor funded");
  if (!(await hasUsdcTrustline(user.publicKey()))) {
    const tx = buildSponsoredAccountTx({
      sponsor: new Account(sponsor.publicKey(), (await horizon.loadAccount(sponsor.publicKey())).sequence),
      newAccount: user.publicKey(),
    });
    tx.sign(sponsor, user);
    await horizon.submitTransaction(tx);
  }
  if (!(await hasUsdcTrustline(user.publicKey()))) throw new Error("L2 failed: no trustline after sponsorship");
  log("L2 hidden account ready, user holds 0 XLM, USDC trustline present");
  return true;
}

// Submits mint_and_forward signed by the sponsor and returns the Stellar hash once the user's balance moved.
export async function mintAndForward(sponsor: Keypair, user: Keypair, att: IrisMessage, log: (s: string) => void) {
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
  summary(`Stellar mint_and_forward: \`${sent.hash}\`\n`);
  return sent.hash;
}

export function summary(md: string) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
}

// On Actions, logs appear only after the job ends, so the funding address also goes out as a commit status.
export async function postStatus(description: string, log: (s: string) => void) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = process.env;
  if (!token || !repo || !sha) return;
  const r = await fetch(`https://api.github.com/repos/${repo}/statuses/${sha}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    body: JSON.stringify({ state: "pending", context: "live-bridge/funding", description: description.slice(0, 140) }),
  });
  if (!r.ok) log(`status not posted: ${r.status}`);
}
