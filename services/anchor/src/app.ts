// Test anchor: SEP-1, SEP-10 and SEP-24 withdrawals to NGN, GHS, TRY and USD. NGN can pay out through Paystack test mode.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { Keypair, StrKey, WebAuth } from "@stellar/stellar-sdk";
import { STELLAR } from "@cashout/core/src/constants";
import { TEST_ACCOUNT, accountError, accountHint, normalizeAccount } from "@cashout/core/src/payoutAccount";
import { signJwt, verifyJwt } from "./jwt.js";
import { RateLimiter, type LimiterFactory } from "@cashout/core/src/rateLimit";
import { DeadlineError } from "@cashout/core/src/deadline";
import { LIMITS, NGN_LIMITS, SERVER_MIN, limitsFor } from "@cashout/core/src/limits";
import { RATES_AS_OF, TEST_PAYOUT_CAP, TEST_RATES, amountOutMinor, feeString } from "@cashout/core/src/testRates";
import {
  approvesTransfers,
  FEE_BPS,
  PAYSTACK_TEST_ACCOUNT,
  payoutMinor,
  simulatedRail,
  type Bank,
  type Rail,
} from "./rails.js";
import { payoutRefFor, settleP2p, type EscrowChain } from "./p2p.js";
import type { Store, Withdrawal } from "./store.js";
import { ESCROW_FEE_BPS, ESCROW_TIMEOUT_SECS } from "@cashout/core/src/escrow";

export interface AnchorConfig {
  homeDomain: string; // e.g. anchor.example.com, no scheme
  baseUrl: string; // https://anchor.example.com
  signingKey: Keypair; // SEP-10 server key
  jwtSecret: string; // at least 32 bytes
  distributionAccount: string; // receives withdrawn USDC; also the P2P treasury
  escrowAdmin?: string; // settles P2P orders the user never confirms
  passphrase?: string;
}

export interface Signer {
  key: string;
  weight: number;
}
export interface AnchorDeps {
  store: Store;
  /** Signers and medium threshold of an existing account, or null if it does not exist. */
  loadAccount: (id: string) => Promise<{ signers: Signer[]; medThreshold: number } | null>;
  now?: () => number;
  /** Catches up on incoming payments before a status read. Hosted runs have no stream. */
  sync?: () => Promise<void>;
  syncWaitMs?: number;
  /** Finishes or refunds transfers that stopped partway. Throttled by the caller. */
  recover?: () => Promise<unknown>;
  rail?: Rail;
  /** The P2P escrow and its LP, when the route is open. */
  p2p?: EscrowChain;
  /** Per-minute request limits. Hosted runs keep them in the database. */
  limiters?: LimiterFactory;
}

export { FEE_BPS };
export const CURRENCIES = ["NGN", "GHS", "TRY", "USD"];
const JWT_TTL = 900;
const CHALLENGE_TTL = 300;
const INTERACTIVE_TTL = 900;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const usdc = (s: string | undefined): number | null =>
  s !== undefined && /^\d{1,7}(\.\d{1,7})?$/.test(s) ? Number(s) : null;

/** A USDC amount for display: three decimals at most, with ~ when rounded. */
export const shownUsdc = (s: string) => {
  if (!/^\d{1,7}(\.\d{1,7})?$/.test(s)) return s;
  const [whole, frac = ""] = s.split(".");
  const units = BigInt(whole + frac.padEnd(7, "0"));
  const rounded = ((units + 5000n) / 10000n) * 10000n;
  const text = (Number(rounded) / 1e7).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  return rounded === units ? text : `~${text}`;
};

const PAGE_CSS = [
  ...[500, 700].map(
    (w) =>
      `@font-face{font-family:Montserrat;font-weight:${w};font-display:swap;src:url(/fonts/montserrat-latin-${w}-normal.woff2) format("woff2")}`,
  ),
  "*{box-sizing:border-box}",
  "body{margin:0;min-height:100vh;padding:16px;font:500 16px/1.5 Montserrat,system-ui,sans-serif;color:#111;background:#d63a63 url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18'%3E%3Ccircle cx='2' cy='2' r='1' fill='%23fff' fill-opacity='.1'/%3E%3C/svg%3E\")}",
  "main{max-width:28rem;margin:0 auto;padding:24px;background:#fff;border:2px solid #111;border-radius:20px}",
  ".brand{display:flex;align-items:center;gap:8px;margin:0 0 12px;font-weight:700}",
  "h1{margin:0 0 20px;font-size:26px;line-height:1.2;font-weight:700}",
  "label,.label{display:block;margin:0 0 16px;font-size:14px;font-weight:700}",
  ".label{margin-bottom:4px}",
  ".amount{margin:0 0 16px;font-size:28px;font-weight:700}",
  "input,select{display:block;width:100%;margin-top:6px;padding:12px;font:500 16px Montserrat,system-ui,sans-serif;color:#111;background:#fff;border:2px solid #ead3da;border-radius:12px;text-overflow:ellipsis}",
  "option{font:400 15px Montserrat,system-ui,sans-serif}",
  "input:focus,select:focus{outline:0;border-color:#d63a63}",
  "small{display:block;margin-top:6px;font-size:13px;font-weight:500;color:#5b5b5b}",
  "button{width:100%;margin-top:4px;padding:14px;font:700 16px Montserrat,system-ui,sans-serif;color:#fff;background:#d63a63;border:0;border-radius:12px;cursor:pointer}",
  "button:hover{background:#b82e53}",
  "strong{font-weight:700}",
  "[role=alert]{padding:10px 12px;color:#b82e53;background:#fce8ee;border-radius:12px}",
  ".foot{margin:20px 0 0;font-size:12px;color:#5b5b5b;text-align:center}",
  ".fixed{margin:0 0 16px;font-size:18px;font-weight:700}",
  "@supports selector(:has(a)){.only{display:none}",
  ...CURRENCIES.map((cur) => `form:has(option[value=${cur}]:checked) .only-${cur}{display:inline}`),
  "}",
].join("");

export function createApp(cfg: AnchorConfig, deps: AnchorDeps) {
  if (Buffer.byteLength(cfg.jwtSecret) < 32) throw new Error("jwtSecret must be at least 32 bytes");
  const passphrase = cfg.passphrase ?? STELLAR.passphrase;
  const now = deps.now ?? (() => Date.now());
  const server = cfg.signingKey.publicKey();
  const iss = `${cfg.baseUrl}/auth`;
  // Status reads wait a few seconds at most for new payments; the rest is picked up on the next read.
  const catchUp = async () => {
    if (!deps.sync) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<void>((done) => (timer = setTimeout(done, deps.syncWaitMs ?? 5000)));
    await Promise.race([deps.sync().catch(() => undefined), wait]);
    clearTimeout(timer);
  };
  const limit: LimiterFactory = deps.limiters ?? ((_n, max, windowMs) => new RateLimiter(max, windowMs, now));
  const authLimit = limit("anchor-auth", 20, 60_000);
  const writeLimit = limit("anchor-writes", 10, 60_000);
  const rail = deps.rail ?? simulatedRail;
  const app = new Hono();

  const ip = (c: Context) => c.req.header("x-forwarded-for")?.split(",")[0].trim() || "local";
  const bad = (c: Context, error: string, status: 400 | 401 | 403 | 404 | 429 = 400) => c.json({ error }, status);

  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cache-Control", "no-store");
  });
  // Wallets call these from the browser, so CORS is open; nothing here uses cookies.
  app.use("*", async (c, next) => {
    if (c.req.method === "OPTIONS") {
      c.header("Access-Control-Allow-Origin", "*");
      c.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
      c.header("Access-Control-Allow-Methods", "GET, POST");
      return c.body(null, 204);
    }
    await next();
    if (!c.req.path.startsWith("/sep24/webapp")) c.header("Access-Control-Allow-Origin", "*");
  });

  app.get("/.well-known/stellar.toml", (c) => {
    const toml = [
      `NETWORK_PASSPHRASE="${passphrase}"`,
      `SIGNING_KEY="${server}"`,
      `WEB_AUTH_ENDPOINT="${cfg.baseUrl}/auth"`,
      `TRANSFER_SERVER_SEP0024="${cfg.baseUrl}/sep24"`,
      `ACCOUNTS=["${cfg.distributionAccount}"]`,
      "",
      "[DOCUMENTATION]",
      `ORG_NAME="PinkBunny test anchor"`,
      `ORG_DESCRIPTION="Testnet only. No real money moves. NGN payouts can run in Paystack test mode."`,
      "",
      "[[CURRENCIES]]",
      `code="USDC"`,
      `issuer="${STELLAR.usdcIssuer}"`,
      `status="test"`,
      `is_asset_anchored=false`,
    ].join("\n");
    return c.text(toml, 200, { "Content-Type": "text/plain; charset=utf-8" });
  });

  // SEP-10: challenge.
  app.get("/auth", async (c) => {
    if (!(await authLimit.allow(ip(c)))) return bad(c, "too many requests", 429);
    const account = c.req.query("account") ?? "";
    const home = c.req.query("home_domain") ?? cfg.homeDomain;
    if (!StrKey.isValidEd25519PublicKey(account)) return bad(c, "account must be a G... address");
    if (home !== cfg.homeDomain) return bad(c, "unknown home_domain");
    if (c.req.query("client_domain")) return bad(c, "client_domain is not supported");
    const transaction = WebAuth.buildChallengeTx(
      cfg.signingKey,
      account,
      cfg.homeDomain,
      CHALLENGE_TTL,
      passphrase,
      new URL(cfg.baseUrl).host,
    );
    return c.json({ transaction, network_passphrase: passphrase });
  });

  // SEP-10: signed challenge for a token.
  app.post("/auth", async (c) => {
    if (!(await authLimit.allow(ip(c)))) return bad(c, "too many requests", 429);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const xdr = typeof body.transaction === "string" ? body.transaction : "";
    if (!xdr || xdr.length > 4096) return bad(c, "transaction is required");
    const webAuthDomain = new URL(cfg.baseUrl).host;
    try {
      const { tx, clientAccountID, memo } = WebAuth.readChallengeTx(
        xdr,
        server,
        passphrase,
        cfg.homeDomain,
        webAuthDomain,
      );
      if (memo) return bad(c, "memos are not supported");
      // The SDK allows five minutes of clock skew past maxTime; we do not.
      if (!tx.timeBounds || Number(tx.timeBounds.maxTime) < now() / 1000) return bad(c, "challenge expired");
      const acct = await deps.loadAccount(clientAccountID);
      if (acct) {
        WebAuth.verifyChallengeTxThreshold(
          xdr,
          server,
          passphrase,
          acct.medThreshold,
          acct.signers.map((s) => ({ key: s.key, weight: s.weight, type: "ed25519_public_key" })) as never,
          cfg.homeDomain,
          webAuthDomain,
        );
      } else {
        WebAuth.verifyChallengeTxSigners(xdr, server, passphrase, [clientAccountID], cfg.homeDomain, webAuthDomain);
      }
      const hash = Buffer.from(tx.hash()).toString("hex");
      const t = Math.floor(now() / 1000);
      if (!(await deps.store.useChallenge(hash, now() + CHALLENGE_TTL * 1000))) return bad(c, "challenge already used");
      const token = signJwt({ iss, sub: clientAccountID, iat: t, exp: t + JWT_TTL, jti: hash }, cfg.jwtSecret);
      return c.json({ token });
    } catch (e) {
      if (e instanceof DeadlineError) return c.json({ error: "busy, try again" }, 503);
      return bad(c, "challenge did not verify");
    }
  });

  const session = (c: Context) => {
    const h = c.req.header("authorization") ?? "";
    const m = /^Bearer (\S+)$/.exec(h);
    return m ? verifyJwt(m[1], cfg.jwtSecret, iss, now() / 1000) : null;
  };

  app.get("/sep24/info", (c) =>
    c.json({
      deposit: { USDC: { enabled: false } },
      withdraw: { USDC: { enabled: true, min_amount: SERVER_MIN, max_amount: LIMITS.max, fee_percent: FEE_BPS / 100 } },
      fee: { enabled: false },
      features: { account_creation: false, claimable_balances: false },
    }),
  );

  app.post("/sep24/transactions/withdraw/interactive", async (c) => {
    const s = session(c);
    if (!s) return bad(c, "authentication required", 403);
    if (!(await writeLimit.allow(s.sub))) return bad(c, "too many requests", 429);
    const ct = c.req.header("content-type") ?? "";
    const body = (
      ct.includes("json") ? await c.req.json().catch(() => ({})) : await c.req.parseBody().catch(() => ({}))
    ) as Record<string, unknown>;
    if (body.asset_code !== "USDC") return bad(c, "only USDC is supported");
    if (body.asset_issuer !== undefined && body.asset_issuer !== STELLAR.usdcIssuer) return bad(c, "unknown issuer");
    if (body.account !== undefined && body.account !== s.sub) return bad(c, "account must match the token");
    let amountIn: string | undefined;
    if (body.amount !== undefined) {
      const a = usdc(String(body.amount));
      if (a === null || a < SERVER_MIN || a > LIMITS.max)
        return bad(c, `amount must be between ${SERVER_MIN} and ${LIMITS.max}`);
      amountIn = String(body.amount);
    }
    // Optional prefill from the wallet: SEP-24 destination_asset and SEP-9 account fields.
    let currency: string | undefined;
    if (body.destination_asset !== undefined) {
      currency = /^iso4217:([A-Z]{3})$/.exec(String(body.destination_asset))?.[1];
      if (!currency || !CURRENCIES.includes(currency)) return bad(c, "unsupported destination_asset");
    }
    const given = body.bank_account_number ?? body.mobile_number;
    let payoutAccount: string | undefined;
    if (given !== undefined) {
      if (!currency) return bad(c, "destination_asset is required with account details");
      if (accountError(currency, String(given))) return bad(c, "invalid account details");
      payoutAccount = normalizeAccount(String(given));
    }
    const id = randomUUID();
    const token = randomBytes(24).toString("base64url");
    const w: Withdrawal = {
      id,
      account: s.sub,
      status: "incomplete",
      amountIn,
      currency,
      payoutAccount,
      memo: randomBytes(12).toString("hex"),
      interactiveTokenHash: sha256(token),
      interactiveExpires: now() + INTERACTIVE_TTL * 1000,
      startedAt: new Date(now()).toISOString(),
    };
    await deps.store.put(w);
    return c.json({
      type: "interactive_customer_info_needed",
      url: `${cfg.baseUrl}/sep24/webapp/${id}?token=${token}`,
      id,
    });
  });

  const view = (w: Withdrawal) => {
    return {
      id: w.id,
      kind: "withdrawal",
      status: w.status,
      amount_in: w.amountIn,
      amount_in_asset: `stellar:USDC:${STELLAR.usdcIssuer}`,
      amount_fee: w.amountIn ? feeString(w.amountIn) : undefined,
      amount_out:
        w.amountIn && w.currency && TEST_RATES[w.currency]
          ? (payoutMinor(w.amountIn, w.currency) / 100).toFixed(2)
          : undefined,
      amount_out_asset: w.currency ? `iso4217:${w.currency}` : undefined,
      started_at: w.startedAt,
      completed_at: w.completedAt,
      stellar_transaction_id: w.stellarTxId,
      external_transaction_id: w.externalTxId,
      more_info_url: `${cfg.baseUrl}/sep24/status/${w.id}`,
      ...(w.status === "pending_user_transfer_start" && {
        withdraw_anchor_account: cfg.distributionAccount,
        withdraw_memo: w.memo,
        withdraw_memo_type: "text",
      }),
      message:
        w.currency && rail.sandbox(w.currency)
          ? "Testnet. Paid out through a provider sandbox."
          : "Testnet. The payout is simulated.",
    };
  };

  app.get("/sep24/transaction", async (c) => {
    const s = session(c);
    if (!s) return bad(c, "authentication required", 403);
    await catchUp();
    const w = await deps.store.get(c.req.query("id") ?? "");
    if (!w || w.account !== s.sub || w.p2p) return bad(c, "not found", 404);
    return c.json({ transaction: view(w) });
  });

  app.get("/sep24/transactions", async (c) => {
    const s = session(c);
    if (!s) return bad(c, "authentication required", 403);
    if (c.req.query("asset_code") && c.req.query("asset_code") !== "USDC") return c.json({ transactions: [] });
    await catchUp();
    const rows = (await deps.store.byAccount(s.sub)).filter((w) => !w.p2p);
    return c.json({ transactions: rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(view) });
  });

  // Interactive flow. The one-time token in the URL is the only credential.
  const page = (c: Context, title: string, inner: string, status: 200 | 400 | 403 | 404 | 500 = 200) =>
    c.html(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body><main><p class="brand"><img src="/favicon.svg" alt="" width="28" height="28">PinkBunny</p><h1>${esc(title)}</h1>${inner}<p class="foot">Testnet. No real money moves.</p></main></body></html>`,
      status,
      {
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'self'; base-uri 'none'",
      },
    );

  // A failed page shows the branded screen and a failed API call a plain error; details stay in the logs.
  app.onError((e, c) => {
    console.error(`${c.req.method} ${c.req.path} failed: ${e.message}`);
    const html = /\/(webapp|status)\//.test(c.req.path) || (c.req.header("accept") ?? "").includes("text/html");
    if (html) return page(c, "Something went wrong", '<p role="alert">Please try again in a moment.</p>', 500);
    return c.json({ error: "server error" }, 500);
  });

  const interactive = async (c: Context) => {
    const w = await deps.store.get(c.req.param("id") ?? "");
    const token = c.req.query("token") ?? "";
    if (!w || w.status !== "incomplete" || w.interactiveExpires < now() || sha256(token) !== w.interactiveTokenHash)
      return null;
    return { w, token };
  };

  // A provider outage leaves the form usable; the payout then fails visibly instead.
  const ngnBanks = () => rail.banks("NGN").catch(() => []);
  const ngnLow = () => rail.low?.("NGN").catch(() => false) ?? Promise.resolve(false);
  const LOW_NOTE =
    "Naira test payouts are paused because the shared test balance is low. Pick another currency for now.";

  const ACCOUNT_LABEL: Record<string, string> = {
    NGN: "Account number",
    GHS: "Mobile money number",
    TRY: "IBAN",
    USD: "Account number",
  };
  // Parts for one currency carry its class. Without a fixed currency, CSS shows only the selected one's.
  const only = (cur: string, html: string) => `<span class="only only-${cur}">${html}</span>`;

  const form = (w: Withdrawal, token: string, banks: Bank[], err = "", values: Record<string, string> = {}) => {
    const fixed = w.currency;
    const shown = fixed ? [fixed] : CURRENCIES;
    const picked = values.currency ?? fixed;
    const pick = (html: string, cur: string) => (fixed ? html : only(cur, html));
    const currencyField = fixed
      ? `<p class="label">Pay out in</p><p class="fixed">${esc(fixed)}</p><input type="hidden" name="currency" value="${esc(fixed)}">`
      : `<label>Pay out in<select name="currency">${CURRENCIES.map(
          (cur) => `<option value="${cur}"${picked === cur ? " selected" : ""}>${cur}</option>`,
        ).join("")}</select></label>`;
    const amount = values.amount ?? w.amountIn ?? "";
    const amountField = w.amountIn
      ? `<p class="label">Amount</p><p class="amount">${esc(shownUsdc(amount))} USDC</p><input type="hidden" name="amount" value="${esc(amount)}">`
      : `<label>Amount (USDC)<input name="amount" inputmode="decimal" maxlength="15" value="${esc(amount)}" required></label>`;
    const bankField =
      banks.length && shown.includes("NGN")
        ? pick(
            `<label>Bank<select name="bank_code"><option value="">Choose a bank</option>${banks
              .map(
                (b) =>
                  `<option value="${esc(b.code)}"${(values.bank_code ?? w.bankCode) === b.code ? " selected" : ""}>${esc(b.name)}</option>`,
              )
              .join("")}</select>${
              rail.sandbox("NGN")
                ? `<small>Testing? Use Zenith Bank and account ${PAYSTACK_TEST_ACCOUNT.account}, or your own Paystack test account. Each naira payout is capped at ${TEST_PAYOUT_CAP.NGN} NGN.</small>`
                : ""
            }</label>`,
            "NGN",
          )
        : "";
    const label = shown.map((cur) => pick(esc(ACCOUNT_LABEL[cur] ?? "Account"), cur)).join("");
    const testUse = (cur: string) =>
      cur === "NGN" || !TEST_ACCOUNT[cur]
        ? ""
        : `<br>Testing? Use ${esc(TEST_ACCOUNT[cur]!.account)} or your own test number.`;
    const hint = shown.map((cur) => pick(`Enter ${esc(accountHint(cur))}${testUse(cur)}`, cur)).join("");
    return `${err ? `<p role="alert">${esc(err)}</p>` : ""}<form method="post" action="${esc(w.id)}?token=${esc(token)}">
${amountField}
${currencyField}
${bankField}<label>${label}<input name="payout_account" maxlength="40" autocomplete="off" value="${esc(values.payout_account ?? w.payoutAccount ?? "")}" required><small>${hint}</small></label>
<button type="submit">Continue</button></form>`;
  };

  const money = (minor: number) => (minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
  const quote = (amount: string, cur: string) => {
    const out = payoutMinor(amount, cur);
    const full = amountOutMinor(amount, cur);
    const cap = out < full ? `<br>Test payouts send at most ${TEST_PAYOUT_CAP.NGN} NGN.` : "";
    return `<p>Paid on Stellar: ${esc(shownUsdc(amount))} USDC. Our fee ${feeString(amount).replace(/0+$/, "").replace(/\.$/, "")} USDC (${FEE_BPS / 100}%).<br>You receive <strong>${money(out)} ${esc(cur)}</strong> at the reference rate 1 USDC = ${TEST_RATES[cur]} ${esc(cur)} (${RATES_AS_OF}).${cap}</p>`;
  };

  app.get("/sep24/webapp/:id", async (c) => {
    const v = await interactive(c);
    if (!v) return page(c, "Link expired", "<p>Start the withdrawal again from your wallet.</p>", 403);
    const [banks, low] = await Promise.all([ngnBanks(), ngnLow()]);
    const note = low && (!v.w.currency || v.w.currency === "NGN") ? LOW_NOTE : "";
    return page(c, "Withdraw USDC", form(v.w, v.token, banks, note));
  });

  app.post("/sep24/webapp/:id", async (c) => {
    const v = await interactive(c);
    if (!v) return page(c, "Link expired", "<p>Start the withdrawal again from your wallet.</p>", 403);
    const b = await c.req.parseBody();
    const values = {
      amount: String(b.amount ?? "").trim(),
      currency: String(b.currency ?? ""),
      payout_account: String(b.payout_account ?? ""),
      bank_code: String(b.bank_code ?? ""),
    };
    const banks = await ngnBanks();
    const a = usdc(values.amount);
    let err = "";
    const max = limitsFor(values.currency).max;
    if (a === null || a < SERVER_MIN) err = "Enter an amount in USDC";
    else if (a > max)
      err = values.currency === "NGN" ? `Naira test payouts go up to ${max} USDC` : `The maximum is ${max} USDC`;
    else if (!CURRENCIES.includes(values.currency) || (v.w.currency && values.currency !== v.w.currency))
      err = "Pick a payout currency";
    else err = accountError(values.currency, values.payout_account) ?? "";
    if (!err && values.currency === "NGN" && banks.length && !banks.some((x) => x.code === values.bank_code))
      err = "Pick your bank";
    if (!err && values.currency === "NGN" && (await ngnLow())) err = LOW_NOTE;
    if (err) return page(c, "Withdraw USDC", form(v.w, v.token, banks, err, values), 400);
    await deps.store.put({
      ...v.w,
      status: "pending_user_transfer_start",
      amountIn: values.amount,
      currency: values.currency,
      payoutAccount: normalizeAccount(values.payout_account),
      bankCode: values.currency === "NGN" && banks.length ? values.bank_code : undefined,
      interactiveTokenHash: "", // single use
    });
    return page(
      c,
      "Almost done",
      `${quote(values.amount, values.currency)}<p>Return to your wallet to send the USDC.</p>`,
    );
  });

  // Paystack's Transfer approvals URL: 200 approves, 400 rejects.
  app.post("/paystack/approve", async (c) => {
    const raw = await c.req.text();
    let payload: unknown = null;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = Object.fromEntries(new URLSearchParams(raw));
    }
    if (await approvesTransfers(deps.store, payload)) {
      console.info("paystack approval approved");
      return c.json({ approved: true });
    }
    console.warn(`paystack approval rejected: ${c.req.header("content-type") ?? "no type"} ${keysOf(payload)}`);
    return bad(c, "transfer not recognised");
  });

  // P2P: the user locks USDC in the escrow for our LP, which pays the bank and marks the order paid.
  const chain = deps.p2p;
  const p2pView = (w: Withdrawal) => ({
    id: w.id,
    status: w.status,
    amount_in: w.amountIn,
    amount_out: w.amountIn ? (payoutMinor(w.amountIn, "NGN") / 100).toFixed(2) : undefined,
    amount_out_asset: "iso4217:NGN",
    order_id: w.p2p?.orderId,
    chain_state: w.p2p?.chain,
    deadline: w.p2p?.deadline,
    external_transaction_id: w.externalTxId,
    message: rail.sandbox("NGN")
      ? "Testnet. Paid out through a provider sandbox."
      : "Testnet. The payout is simulated.",
  });
  const ownP2p = async (c: Context) => {
    const s = session(c);
    if (!s) return null;
    const w = await deps.store.get(c.req.param("id") ?? "");
    return w?.p2p && w.account === s.sub ? w : undefined;
  };

  // Public settings. contract is null until the escrow is deployed and configured.
  app.get("/p2p/info", (c) =>
    c.json({
      contract: chain?.contract ?? null,
      lp: chain?.lp ?? cfg.distributionAccount,
      admin: cfg.escrowAdmin ?? null,
      treasury: cfg.distributionAccount,
      fee_bps: ESCROW_FEE_BPS,
      timeout_secs: ESCROW_TIMEOUT_SECS,
      currencies: ["NGN"],
      min_amount: SERVER_MIN,
      max_amount: NGN_LIMITS.max,
    }),
  );

  app.get("/p2p/banks", async (c) => c.json((await ngnBanks()).map(({ code, name }) => ({ code, name }))));

  app.post("/p2p/orders", async (c) => {
    if (!chain) return bad(c, "p2p is not open", 404);
    const s = session(c);
    if (!s) return bad(c, "authentication required", 403);
    if (!(await writeLimit.allow(s.sub))) return bad(c, "too many requests", 429);
    const b = ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    const amount = String(b.amount ?? "");
    const a = usdc(amount);
    if (a === null || a < SERVER_MIN || a > NGN_LIMITS.max)
      return bad(c, `amount must be between ${SERVER_MIN} and ${NGN_LIMITS.max}`);
    const account = String(b.account_number ?? "");
    if (accountError("NGN", account)) return bad(c, "invalid account details");
    const banks = await ngnBanks();
    const bankCode = banks.length ? String(b.bank_code ?? "") : undefined;
    if (banks.length && !banks.some((x) => x.code === bankCode)) return bad(c, "pick your bank");
    if (await ngnLow()) return bad(c, LOW_NOTE);
    const id = randomUUID();
    const payoutAccount = normalizeAccount(account);
    const w: Withdrawal = {
      id,
      account: s.sub,
      status: "incomplete",
      amountIn: amount,
      currency: "NGN",
      payoutAccount,
      bankCode,
      memo: randomBytes(12).toString("hex"),
      interactiveTokenHash: "",
      interactiveExpires: 0,
      startedAt: new Date(now()).toISOString(),
      p2p: { payoutRef: payoutRefFor(id, bankCode, payoutAccount) },
    };
    await deps.store.put(w);
    return c.json({ id, contract: chain.contract, lp: chain.lp, amount, payout_ref: w.p2p!.payoutRef });
  });

  app.post("/p2p/orders/:id/lock", async (c) => {
    const w = await ownP2p(c);
    if (w === null) return bad(c, "authentication required", 403);
    if (!w) return bad(c, "not found", 404);
    const { hash } = ((await c.req.json().catch(() => ({}))) ?? {}) as { hash?: unknown };
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return bad(c, "invalid hash");
    const locked: Withdrawal = { ...w, status: "pending_user_transfer_start", p2p: { ...w.p2p!, lockTx: hash } };
    if (!(await deps.store.claim(locked, "incomplete"))) return bad(c, "order already locked");
    return c.json(p2pView(locked));
  });

  app.get("/p2p/orders/:id", async (c) => {
    const w = await ownP2p(c);
    if (w === null) return bad(c, "authentication required", 403);
    if (!w || !chain) return bad(c, "not found", 404);
    try {
      return c.json(p2pView(await settleP2p(w, { store: deps.store, rail, chain, now })));
    } catch (e) {
      console.error(`p2p read ${w.id} failed: ${(e as Error).message}`);
      return c.json(p2pView(w));
    }
  });

  // Called on a schedule. It only finishes work already on record, so it needs no caller identity.
  app.post("/recover", async (c) => {
    await catchUp();
    await deps.recover?.().catch((e: Error) => console.error(`recover failed: ${e.message}`));
    return c.json({ ok: true });
  });

  app.get("/sep24/status/:id", async (c) => {
    await catchUp();
    const w = await deps.store.get(c.req.param("id"));
    if (!w) return page(c, "Not found", "<p>No such withdrawal.</p>", 404);
    return page(c, "Withdrawal status", `<p>${esc(w.status.replace(/_/g, " "))}</p>`);
  });

  return app;
}

// Field names only, never values, so a rejected approval can be diagnosed without logging bank details.
function keysOf(v: unknown, depth = 0): string {
  if (Array.isArray(v)) return `[${v.length}]${v.length ? keysOf(v[0], depth) : ""}`;
  if (!v || typeof v !== "object" || depth > 2) return typeof v;
  return `{${Object.entries(v)
    .map(([k, x]) => `${k}:${keysOf(x, depth + 1)}`)
    .join(",")}}`;
}
