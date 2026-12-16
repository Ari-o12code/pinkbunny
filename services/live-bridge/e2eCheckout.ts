// End-to-end checkout from a Stellar wallet: a fresh payer swaps XLM and pays the merchant, then the merchant verifies it.
import { Asset, BASE_FEE, Horizon, Keypair, Memo, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR, testnetUsdc, verifyStellarPayment, xlmToUsdcOp } from "@cashout/core";

const MERCHANT = process.env.MERCHANT?.trim() || "GDLZVWGAMXWYMJVFT3EGGYZN7M6WOL5GGTENEX64DUKY4GRAVQDA6QYO";
const AMOUNT = process.env.AMOUNT?.trim() || "1";
// A Solana devnet checkout that the CCTP forwarder minted and passed on to the demo shop.
const BRIDGED = {
  tx: "7bed33939194573b4b2b577a9060f1d58c4c51a5cd858d7517484a1b28322e27",
  to: "GD7SNYA5ILTP3GGGQ5JPBGHZBEVMRYQ5IB7O7LGYZCSO7AK7AYHYPVD6",
  amount: "2",
};
const REFERENCE = `e2e-${Date.now().toString(36)}`;
const horizon = new Horizon.Server(STELLAR.horizon);
const log = (s: string) => console.log(`[checkout] ${s}`);

async function main() {
  const merchant = await horizon.loadAccount(MERCHANT);
  const line = merchant.balances.find(
    (b) => "asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === STELLAR.usdcIssuer,
  );
  if (!line) throw new Error("merchant has no USDC trustline");
  log(`C1 merchant ${MERCHANT.slice(0, 6)} accepts USDC, holds ${line.balance}`);

  const payer = Keypair.random();
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${payer.publicKey()}`);
  if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
  const paths = await horizon.strictReceivePaths([Asset.native()], testnetUsdc(), AMOUNT).call();
  const best = paths.records.sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0];
  if (!best) throw new Error("no XLM to USDC path on the testnet DEX");
  const tx = new TransactionBuilder(await horizon.loadAccount(payer.publicKey()), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(
      xlmToUsdcOp({
        account: payer.publicKey(),
        usdcAmount: AMOUNT,
        maxXlm: (Number(best.source_amount) * 1.05).toFixed(7),
        path: best.path.map((p) =>
          p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer),
        ),
        destination: MERCHANT,
      }),
    )
    .addMemo(Memo.text(REFERENCE))
    .setTimeout(120)
    .build();
  tx.sign(payer);
  const sent = await horizon.submitTransaction(tx);
  log(`C2 payer swapped XLM and paid ${AMOUNT} USDC with reference ${REFERENCE}: ${sent.hash.slice(0, 12)}`);

  const problems = await verifyStellarPayment(sent.hash, { to: MERCHANT, amount: AMOUNT, memo: REFERENCE });
  if (problems.length) throw new Error(`C3 merchant check failed: ${problems.join("; ")}`);
  const wrong = await verifyStellarPayment(sent.hash, { to: MERCHANT, amount: AMOUNT, memo: "other-order" });
  if (!wrong.length) throw new Error("C3 the check accepted a payment for another order");
  log("C3 merchant verified recipient, amount and reference on Horizon, and refused it for another order");

  const bridged = await verifyStellarPayment(BRIDGED.tx, { to: BRIDGED.to, amount: BRIDGED.amount });
  if (bridged.length) throw new Error(`C4 bridged check failed: ${bridged.join("; ")}`);
  const short = await verifyStellarPayment(BRIDGED.tx, { to: BRIDGED.to, amount: "3" });
  if (!short.length) throw new Error("C4 the check accepted a bridged payment that was short");
  log("C4 merchant verified a bridged Solana checkout on Horizon, and refused it for a larger order");
}

main().catch((e) => {
  console.error(`[checkout] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
