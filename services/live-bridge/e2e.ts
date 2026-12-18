// End-to-end check against the hosted site: sponsored account, SEP-10, SEP-24 form, relayed payment, payout.
// The CCTP leg is covered by run.ts. Here USDC is bought on the testnet DEX, then reaches the user through a
// Soroban transfer sent without waiting, like a bridge mint, so the payment must wait for it to land.
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  type Transaction,
} from "@stellar/stellar-sdk";
import {
  STELLAR,
  checkSponsoredAccountTx,
  addWalletSignatures,
  readAnchorToml,
  sep10Token,
  sep24Transaction,
  sep24Withdraw,
  testnetUsdc,
  xlmToUsdcOp,
} from "@cashout/core";

const SITE = process.env.SITE?.trim() || "www.pinkbunny.app";
const CURRENCY = process.env.CURRENCY?.trim() || "NGN";
const AMOUNT = process.env.AMOUNT?.trim() || (CURRENCY === "NGN" ? "0.1" : "2");
// Paystack's documented test recipient for NGN: Zenith Bank. The others are format-valid test values.
const TEST_BANK = "057";
const TEST_ACCOUNTS: Record<string, string> = {
  NGN: "1000000001",
  GHS: "0241234567",
  TRY: "TR330006100519786457841326",
  USD: "123456789",
};
const TEST_ACCOUNT = TEST_ACCOUNTS[CURRENCY];
// "stellar": cash out from the user's own funded Stellar wallet, as Freighter does, instead of a sponsored account.
const OWN_WALLET = process.env.ROUTE?.trim() === "stellar";
const RELAYER = `https://${SITE}/relayer`;
const horizon = new Horizon.Server(STELLAR.horizon);
const log = (s: string) => console.log(`[e2e] ${s}`);
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function post(path: string, body: unknown) {
  const r = await fetch(`${RELAYER}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, string>;
  if (!r.ok) throw new Error(`relayer ${path} ${r.status}: ${j.error ?? ""}`);
  return j;
}

async function usdcBalance(account: string): Promise<number> {
  const a = await horizon.loadAccount(account);
  const b = a.balances.find(
    (x) => "asset_code" in x && x.asset_code === "USDC" && x.asset_issuer === STELLAR.usdcIssuer,
  );
  return Number(b?.balance ?? 0);
}

/** Signs the way a browser wallet answers: a re-encoded copy carrying every signature, old ones included. */
const walletSigner = (k: Keypair) => ({
  publicKey: () => k.publicKey(),
  async signTx(tx: Transaction) {
    const copy = TransactionBuilder.fromXDR(tx.toXDR(), STELLAR.passphrase) as Transaction;
    copy.sign(k);
    if (!addWalletSignatures(tx, copy)) throw new Error("wallet changed the transaction");
  },
});

/** Same rule as the app: spend only once the USDC shows, and give up after two minutes. */
async function waitForUsdc(account: string, want: number): Promise<number> {
  const start = Date.now();
  while ((await usdcBalance(account)) < want) {
    if (Date.now() - start > 120_000) throw new Error("USDC never landed");
    await sleep(2000);
  }
  return Date.now() - start;
}

/** A Soroban USDC transfer handed to the network without waiting for the ledger, as the relayer did for mints. */
async function sendWithoutWaiting(from: Keypair, to: string, amount: string) {
  const soroban = new rpc.Server(STELLAR.rpc);
  const units = BigInt(Math.round(Number(amount) * 1e7));
  const tx = new TransactionBuilder(await soroban.getAccount(from.publicKey()), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: STELLAR.usdcContract,
        function: "transfer",
        args: [
          new Address(from.publicKey()).toScVal(),
          new Address(to).toScVal(),
          nativeToScVal(units, { type: "i128" }),
        ],
      }),
    )
    .setTimeout(120)
    .build();
  const ready = await soroban.prepareTransaction(tx);
  ready.sign(from);
  const r = await soroban.sendTransaction(ready);
  if (r.status !== "PENDING") throw new Error(`transfer ${r.status}`);
  return r.status;
}

async function buyUsdc(payer: Keypair) {
  const paths = await horizon.strictReceivePaths([Asset.native()], testnetUsdc(), AMOUNT).call();
  const best = paths.records.sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0];
  if (!best) throw new Error("no XLM to USDC path on the testnet DEX");
  const payerAcct = await horizon.loadAccount(payer.publicKey());
  const swap = new TransactionBuilder(payerAcct, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.changeTrust({ asset: testnetUsdc() }))
    .addOperation(
      xlmToUsdcOp({
        account: payer.publicKey(),
        usdcAmount: AMOUNT,
        maxXlm: (Number(best.source_amount) * 1.05).toFixed(7),
        path: best.path.map((p) =>
          p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer),
        ),
        destination: payer.publicKey(),
      }),
    )
    .setTimeout(120)
    .build();
  swap.sign(payer);
  await horizon.submitTransaction(swap);
  log(`E3 bought ${AMOUNT} USDC for about ${Number(best.source_amount).toFixed(2)} XLM`);
}

/** Starts the SEP-24 withdrawal and submits its payout form, as the popup would. */
async function startPayout(toml: Awaited<ReturnType<typeof readAnchorToml>>, token: string, account: string) {
  const start = await sep24Withdraw(toml, token, {
    asset: "USDC",
    account,
    amount: AMOUNT,
    extra: { destination_asset: `iso4217:${CURRENCY}`, bank_account_number: TEST_ACCOUNT },
  });
  const { id, url } = start.body as { id?: string; url?: string };
  if (start.status !== 200 || !id || !url) throw new Error(`withdraw start ${start.status}`);
  const page = await (await fetch(url)).text();
  const banks = CURRENCY === "NGN" ? [...page.matchAll(/<option value="(\d+)"/g)].map((m) => m[1]) : [];
  const bank = banks.includes(TEST_BANK) ? TEST_BANK : banks[0];
  const form = new URLSearchParams({ amount: AMOUNT, currency: CURRENCY, payout_account: TEST_ACCOUNT });
  if (bank) form.set("bank_code", bank);
  const action = page.match(/<form method="post" action="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&");
  if (!action) throw new Error("payout form has no action");
  const sent = await fetch(new URL(action, url), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  if (sent.status !== 200) throw new Error(`payout form ${sent.status}`);
  log(
    `E5 payout form accepted${bank ? `, bank ${bank} of ${banks.length} listed` : ", no bank list (simulated payout)"}`,
  );
  return id;
}

async function main() {
  if (!TEST_ACCOUNT) throw new Error(`unsupported currency ${CURRENCY}`);
  const payer = Keypair.random();
  const user = OWN_WALLET ? payer : Keypair.random();
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${payer.publicKey()}`);
  if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
  log("E1 throwaway XLM account funded");

  if (!OWN_WALLET) {
    const built = await post("/v1/accounts", { account: user.publicKey() });
    const opener = TransactionBuilder.fromXDR(built.transaction, STELLAR.passphrase);
    if ("innerTransaction" in opener) throw new Error("unexpected fee bump");
    if (checkSponsoredAccountTx(opener, opener.source) !== user.publicKey())
      throw new Error("account tx for someone else");
    opener.sign(user);
    await post("/v1/accounts/submit", { transaction: opener.toXDR() });
    log("E2 relayer opened a sponsored account with a USDC trustline");
  }

  await buyUsdc(payer);

  const toml = await readAnchorToml(SITE);
  const token = await sep10Token(SITE, toml, OWN_WALLET ? walletSigner(user) : user);
  log(`E4 signed in to the anchor with SEP-10${OWN_WALLET ? " from an own wallet, signed like Freighter" : ""}`);

  const id = await startPayout(toml, token, user.publicKey());

  let t = await sep24Transaction(toml, token, id);
  if (t.status !== "pending_user_transfer_start") throw new Error(`unexpected status ${t.status}`);
  if (OWN_WALLET) await payFromOwnWallet(user, t);
  else await payRelayed(payer, user, t);

  // Retries a slow read as the site does, and counts each one.
  let slow = 0;
  for (let i = 0; i < 40 && t.status !== "completed" && t.status !== "error"; i++) {
    await sleep(3000);
    try {
      t = await sep24Transaction(toml, token, id);
    } catch (e) {
      const code = (e as { status?: number }).status;
      if (code === undefined || code < 500) throw e;
      slow++;
    }
  }
  if (slow) log(`E8 ${slow} status read(s) answered 5xx and were retried`);
  log(
    `E8 ${CURRENCY} status ${t.status}, ${t.amount_out ?? "?"} out, payout ref ${t.external_transaction_id?.split("-")[0] ?? "none"}: ${t.message ?? ""}`,
  );
  if (t.status !== "completed") throw new Error("payout did not complete");
  if (CURRENCY !== "NGN") return;

  // A payout is at most 140 NGN on testnet, so 14001 kobo never matches.
  const approve = (reference: string) =>
    fetch(`https://${SITE}/anchor/paystack/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reference, amount: 14001 }),
    }).then((r) => r.status);
  const changed = await approve(`pinkbunny-${id}`.toLowerCase());
  const unknown = await approve(`pinkbunny-${crypto.randomUUID()}`);
  log(`E9 approval check refuses a changed amount (${changed}) and an unknown transfer (${unknown})`);
  if (changed !== 400 || unknown !== 400) throw new Error("approval check accepted a transfer it should refuse");
}

async function payFromOwnWallet(user: Keypair, t: Awaited<ReturnType<typeof sep24Transaction>>) {
  const pay = new TransactionBuilder(await horizon.loadAccount(user.publicKey()), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(
      Operation.payment({ destination: t.withdraw_anchor_account!, asset: testnetUsdc(), amount: t.amount_in! }),
    )
    .addMemo(Memo.text(t.withdraw_memo!))
    .setTimeout(120)
    .build();
  await walletSigner(user).signTx(pay);
  const { hash } = await horizon.submitTransaction(pay);
  log(`E7 own wallet paid the anchor: ${hash}`);
}

async function payRelayed(payer: Keypair, user: Keypair, t: Awaited<ReturnType<typeof sep24Transaction>>) {
  const handed = await sendWithoutWaiting(payer, user.publicKey(), AMOUNT);
  const early = await usdcBalance(user.publicKey());
  log(`E6 transfer sent (${handed}), balance right after: ${early}`);
  const waited = await waitForUsdc(user.publicKey(), Number(t.amount_in));
  log(`E6 USDC landed after ${(waited / 1000).toFixed(1)}s`);
  const userAcct = await horizon.loadAccount(user.publicKey());
  const pay = new TransactionBuilder(new Account(user.publicKey(), userAcct.sequence), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(
      Operation.payment({ destination: t.withdraw_anchor_account!, asset: testnetUsdc(), amount: t.amount_in! }),
    )
    .addMemo(Memo.text(t.withdraw_memo!))
    .setTimeout(120)
    .build();
  pay.sign(user);
  const { hash } = await post("/v1/payments", { transaction: pay.toXDR() });
  log(`E7 relayer paid the anchor right away, fee sponsored: ${hash}`);
}

main().catch((e) => {
  console.error(`[e2e] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
