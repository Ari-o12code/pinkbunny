// End-to-end P2P check against the hosted site: lock USDC in the escrow, the provider pays, the user releases.
import { Asset, BASE_FEE, Horizon, Keypair, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import {
  STELLAR,
  checkSponsoredAccountTx,
  escrowCall,
  p2pBanks,
  p2pBase,
  p2pCreate,
  p2pInfo,
  p2pLock,
  p2pStatus,
  readAnchorToml,
  sep10Token,
  testnetUsdc,
  xlmToUsdcOp,
  type P2pStatus,
} from "@cashout/core";

const SITE = process.env.SITE?.trim() || "pinkbunny-psi.vercel.app";
const AMOUNT = process.env.AMOUNT?.trim() || "2";
const TEST_BANK = "057";
const TEST_ACCOUNT = "1000000001";
const RELAYER = `https://${SITE}/relayer`;
const horizon = new Horizon.Server(STELLAR.horizon);
const log = (s: string) => console.log(`[p2p] ${s}`);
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

async function until(read: () => Promise<P2pStatus>, done: (s: P2pStatus) => boolean, what: string) {
  for (let i = 0; i < 40; i++) {
    const s = await read();
    if (s.status === "error") throw new Error(`order stopped while waiting for ${what} (${s.chain_state ?? "?"})`);
    if (done(s)) return s;
    await sleep(3000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function main() {
  const payer = Keypair.random();
  const user = Keypair.random();
  const signer = { publicKey: () => user.publicKey(), signTx: async (t: Transaction) => t.sign(user) };

  const toml = await readAnchorToml(SITE);
  const base = p2pBase(toml);
  const info = await p2pInfo(base);
  if (!info.contract) throw new Error("the escrow is not configured on the site");
  log(`P1 escrow ${info.contract.slice(0, 8)}, provider ${info.lp.slice(0, 6)}, fee ${info.fee_bps} bps`);

  const fb = await fetch(`https://friendbot.stellar.org/?addr=${payer.publicKey()}`);
  if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
  const built = await post("/v1/accounts", { account: user.publicKey() });
  const opener = TransactionBuilder.fromXDR(built.transaction, STELLAR.passphrase);
  if ("innerTransaction" in opener) throw new Error("unexpected fee bump");
  if (checkSponsoredAccountTx(opener, opener.source) !== user.publicKey())
    throw new Error("account tx for someone else");
  opener.sign(user);
  await post("/v1/accounts/submit", { transaction: opener.toXDR() });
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
  log(`P2 sponsored account opened with ${AMOUNT} USDC`);

  const token = await sep10Token(SITE, toml, user);
  const banks = await p2pBanks(base);
  const bank = banks.some((b) => b.code === TEST_BANK) ? TEST_BANK : banks[0]?.code;
  const order = await p2pCreate(base, token, { amount: AMOUNT, account_number: TEST_ACCOUNT, bank_code: bank });
  log(`P3 order created, bank ${bank ?? "none"} of ${banks.length} listed`);

  const policy = { contract: order.contract, lps: [order.lp] };
  const lockTx = await escrowCall(signer, RELAYER, policy, {
    fn: "open",
    lp: order.lp,
    amount: order.amount,
    payout_ref: order.payout_ref,
  });
  await p2pLock(base, token, order.id, lockTx);
  log(`P4 USDC locked in the escrow, fee sponsored: ${lockTx.slice(0, 12)}`);

  const read = () => p2pStatus(base, token, order.id);
  const paid = await until(read, (s) => s.status === "completed", "the provider's payout");
  log(
    `P5 provider paid ${paid.amount_out} NGN, ref ${paid.external_transaction_id?.split("-")[0] ?? "none"}, escrow ${paid.chain_state}`,
  );

  const releaseTx = await escrowCall(signer, RELAYER, policy, { fn: "release", order_id: paid.order_id! });
  const released = await until(read, (s) => s.chain_state === "Released", "the release");
  log(`P6 user released the escrow: ${releaseTx.slice(0, 12)}, order ${released.order_id} ${released.chain_state}`);
}

main().catch((e) => {
  console.error(`[p2p] stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
