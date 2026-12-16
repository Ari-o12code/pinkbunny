// Creates the demo shop's testnet account: a USDC trustline, signed only by the treasury so its funds stay recoverable.
import { appendFileSync } from "node:fs";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core";

const TREASURY = process.env.TREASURY?.trim() || "GD7SNYA5ILTP3GGGQ5JPBGHZBEVMRYQ5IB7O7LGYZCSO7AK7AYHYPVD6";
const horizon = new Horizon.Server(STELLAR.horizon);
const log = (s: string) => console.log(`[merchant] ${s}`);

async function main() {
  await horizon.loadAccount(TREASURY);
  const shop = Keypair.random();
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${shop.publicKey()}`);
  if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
  const tx = new TransactionBuilder(await horizon.loadAccount(shop.publicKey()), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(Operation.changeTrust({ asset: new Asset("USDC", STELLAR.usdcIssuer) }))
    .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: TREASURY, weight: 1 } }))
    .addOperation(Operation.setOptions({ masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 }))
    .setTimeout(120)
    .build();
  tx.sign(shop);
  const sent = await horizon.submitTransaction(tx);

  const acct = await horizon.loadAccount(shop.publicKey());
  const signers = acct.signers.filter((s) => s.weight > 0).map((s) => s.key);
  const trusted = acct.balances.some((b) => "asset_code" in b && b.asset_code === "USDC");
  if (!trusted || signers.length !== 1 || signers[0] !== TREASURY) throw new Error("account setup did not stick");
  log(`demo shop ${shop.publicKey()} accepts USDC and only the treasury signs for it (tx ${sent.hash})`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `Demo shop: \`${shop.publicKey()}\`\n\nSetup tx: \`${sent.hash}\`\n`,
    );
}

main().catch((e) => {
  console.error(`[merchant] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
