// US dollar cash-out on testanchor.stellar.org without a browser: SEP-10, SEP-12 customer, SEP-6 withdraw, payment.
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR, readAnchorToml, sep10Token, testnetUsdc, xlmToUsdcOp, type AnchorToml } from "@cashout/core";

const DOMAIN = "testanchor.stellar.org";
const LISTED_ACCOUNT = "GCSGSR6KQQ5BP2FXVPWRL6SWPUSFWLVONLIBJZUKTVQB5FYJFVL6XOXE";
const AMOUNT = process.env.AMOUNT?.trim() || "2";
// Test values the reference anchor accepts for KYC and bank details.
const TEST_FIELDS: Record<string, string> = {
  first_name: "Test",
  last_name: "Payee",
  email_address: "payee@example.com",
  mobile_number: "+14155550100",
  bank_account_number: "1234567890",
  bank_number: "021000021",
  bank_account_type: "checking",
  bank_name: "Test Bank",
  address: "1 Test Street",
  city: "San Francisco",
  postal_code: "94105",
  country_code: "USA",
  birth_date: "1990-01-01",
  birth_place: "San Francisco",
  birth_country_code: "USA",
  address_country_code: "USA",
  state_or_province: "CA",
  bank_branch_number: "001",
  bank_phone_number: "+14155550101",
  occupation: "Engineer",
  employer_name: "Test Co",
  employer_address: "2 Test Street",
  language_code: "en",
  tax_id: "123456789",
  tax_id_name: "SSN",
  id_type: "passport",
  id_country_code: "USA",
  id_number: "X1234567",
  id_issue_date: "2020-01-01",
  id_expiration_date: "2030-01-01",
};
const horizon = new Horizon.Server(STELLAR.horizon);
const log = (s: string) => console.log(`[usd] ${s}`);
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
type Json = Record<string, unknown>;

async function call(url: string, token: string, init: RequestInit = {}) {
  const r = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });
  return { status: r.status, body: ((await r.json().catch(() => ({}))) ?? {}) as Json };
}

const fieldNames = (fields: unknown) => (fields && typeof fields === "object" ? Object.keys(fields) : []);
const required = (fields: unknown) =>
  Object.entries((fields ?? {}) as Record<string, { optional?: boolean }>)
    .filter(([, f]) => !f?.optional)
    .map(([n]) => n);

async function putCustomer(toml: AnchorToml, token: string, account: string, names: string[], txId?: string) {
  const form = new FormData();
  form.set("account", account);
  if (txId) form.set("transaction_id", txId);
  for (const n of names) if (TEST_FIELDS[n]) form.set(n, TEST_FIELDS[n]);
  const r = await call(`${toml.sep12}/customer`, token, { method: "PUT", body: form });
  if (r.status >= 300) throw new Error(`SEP-12 PUT ${r.status}: ${String(r.body.error ?? "").slice(0, 120)}`);
  const missing = names.filter((n) => !TEST_FIELDS[n]);
  log(
    `K2 customer sent ${names.filter((n) => TEST_FIELDS[n]).join(",")}${missing.length ? `, no value for ${missing}` : ""}`,
  );
}

async function fundUser(payer: Keypair, user: Keypair) {
  for (const k of [payer, user]) {
    const f = await fetch(`https://friendbot.stellar.org/?addr=${k.publicKey()}`);
    if (!f.ok) throw new Error(`friendbot ${f.status}`);
  }
  const u = await horizon.loadAccount(user.publicKey());
  const trust = new TransactionBuilder(u, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.changeTrust({ asset: testnetUsdc() }))
    .setTimeout(120)
    .build();
  trust.sign(user);
  await horizon.submitTransaction(trust);
  const paths = await horizon.strictReceivePaths([Asset.native()], testnetUsdc(), AMOUNT).call();
  const best = paths.records.sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0];
  if (!best) throw new Error("no XLM to USDC path on the testnet DEX");
  const swap = new TransactionBuilder(await horizon.loadAccount(payer.publicKey()), {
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
        destination: user.publicKey(),
      }),
    )
    .setTimeout(120)
    .build();
  swap.sign(payer);
  await horizon.submitTransaction(swap);
  log(`U1 user funded with ${AMOUNT} USDC from the testnet DEX`);
}

async function main() {
  const payer = Keypair.random();
  const user = Keypair.random();
  const toml = await readAnchorToml(DOMAIN);
  if (!toml.sep6 || !toml.sep12) throw new Error("anchor lists no SEP-6 or SEP-12 server");
  const raw = await (await fetch(`https://${DOMAIN}/.well-known/stellar.toml`)).text();
  if (!raw.includes(STELLAR.usdcIssuer)) throw new Error("anchor USDC is not the testnet Circle USDC");
  await fundUser(payer, user);

  const token = await sep10Token(DOMAIN, toml, user);
  log("U2 signed in with SEP-10");

  const info = (await (await fetch(`${toml.sep6}/info`)).json()) as Json;
  const w = ((info.withdraw ?? {}) as Record<string, Json>).USDC;
  if (!w?.enabled) throw new Error("SEP-6 USDC withdraw not enabled");
  const types = Object.keys((w.types ?? {}) as Json);
  const type = types.includes("bank_account") ? "bank_account" : types[0];
  log(`U3 SEP-6 withdraw types ${types.join(",") || "none"}, using ${type}`);

  const need = await call(`${toml.sep12}/customer?account=${user.publicKey()}`, token);
  const needed = fieldNames(need.body.fields);
  log(`K1 customer status ${String(need.body.status)}, requires ${required(need.body.fields).join(",") || "nothing"}`);
  if (needed.length) await putCustomer(toml, token, user.publicKey(), needed);
  const after = await call(`${toml.sep12}/customer?account=${user.publicKey()}`, token);
  log(
    `K3 customer status ${String(after.body.status)}, still requires ${required(after.body.fields).join(",") || "nothing"}`,
  );

  const q = new URLSearchParams({
    asset_code: "USDC",
    type: type ?? "bank_account",
    account: user.publicKey(),
    amount: AMOUNT,
  });
  let start = await call(`${toml.sep6}/withdraw?${q}`, token);
  for (let i = 0; i < 2 && start.body.type === "non_interactive_customer_info_needed"; i++) {
    const more = (start.body.fields as string[] | undefined) ?? [];
    log(`U4 anchor asks for ${more.join(",")}`);
    await putCustomer(toml, token, user.publicKey(), more);
    start = await call(`${toml.sep6}/withdraw?${q}`, token);
  }
  if (start.status !== 200 || typeof start.body.id !== "string")
    throw new Error(
      `SEP-6 withdraw ${start.status}: ${String(start.body.error ?? start.body.type ?? "").slice(0, 120)}`,
    );
  const id = start.body.id;
  log(`U5 withdraw ${id.slice(0, 8)} started, reply has ${Object.keys(start.body).join(",")}`);

  const tx = async () => ((await call(`${toml.sep6}/transaction?id=${id}`, token)).body.transaction ?? {}) as Json;
  let t = await tx();
  log(`U5b transaction has ${Object.keys(t).join(",")}`);
  // The anchor can ask for more details tied to this one withdrawal.
  const forTx = await call(`${toml.sep12}/customer?account=${user.publicKey()}&transaction_id=${id}`, token);
  const txNeeds = required(forTx.body.fields);
  log(`K4 for this withdrawal: status ${String(forTx.body.status)}, requires ${txNeeds.join(",") || "nothing"}`);
  if (txNeeds.length) await putCustomer(toml, token, user.publicKey(), txNeeds, id);
  else await putCustomer(toml, token, user.publicKey(), ["first_name", "last_name", "email_address"], id);
  for (let i = 0; i < 100 && t.status !== "pending_user_transfer_start" && !t.withdraw_anchor_account; i++) {
    const updates = t.required_customer_info_updates ?? t.required_info_updates;
    if (t.status === "pending_customer_info_update" || updates) {
      const more = Array.isArray(updates)
        ? (updates as string[])
        : fieldNames((await call(`${toml.sep12}/customer?account=${user.publicKey()}`, token)).body.fields);
      log(`U5c ${String(t.status)} asks ${more.join(",")}`);
      if (more.length) await putCustomer(toml, token, user.publicKey(), more, id);
    }
    await sleep(3000);
    t = await tx();
  }
  if (!t.withdraw_anchor_account)
    log(`U5d still ${String(t.status)}; more_info_url ${t.more_info_url ? "given" : "absent"}`);
  const anchorAccount = String(t.withdraw_anchor_account ?? start.body.account_id ?? "");
  const memo = String(t.withdraw_memo ?? start.body.memo ?? "");
  const memoType = String(t.withdraw_memo_type ?? start.body.memo_type ?? "text");
  log(
    `U6 status ${String(t.status)}, pay-to ${anchorAccount === LISTED_ACCOUNT ? "matches" : "differs from"} the listed account, memo ${memoType}`,
  );
  if (!anchorAccount || !memo) throw new Error("no pay-to account or memo");

  const memoOf =
    memoType === "id"
      ? Memo.id(memo)
      : memoType === "hash"
        ? Memo.hash(Buffer.from(memo, "base64").toString("hex"))
        : Memo.text(memo);
  const pay = new TransactionBuilder(await horizon.loadAccount(user.publicKey()), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR.passphrase,
  })
    .addOperation(
      Operation.payment({ destination: anchorAccount, asset: testnetUsdc(), amount: String(t.amount_in ?? AMOUNT) }),
    )
    .addMemo(memoOf)
    .setTimeout(120)
    .build();
  pay.sign(user);
  const { hash } = await horizon.submitTransaction(pay);
  log(`U7 paid the anchor ${hash}`);

  for (let i = 0; i < 60 && t.status !== "completed" && t.status !== "error"; i++) {
    await sleep(5000);
    t = await tx();
  }
  log(`U8 status ${String(t.status)}, ${String(t.amount_out ?? "?")} ${String(t.amount_out_asset ?? "USD")} out`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### USD withdraw on ${DOMAIN}\nStatus: ${String(t.status)}\nPay-to account: \`${anchorAccount}\` (${anchorAccount === LISTED_ACCOUNT ? "listed" : "not listed"})\nPayment: \`${hash}\`\n`,
    );
  }
  if (t.status !== "completed") throw new Error("withdraw did not complete");
}

main().catch((e) => {
  console.error(`[usd] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
