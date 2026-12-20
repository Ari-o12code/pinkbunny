// Limits on what the fee-sponsor key will sign, and how often.
import { StrKey, type Transaction } from "@stellar/stellar-sdk";
import { STELLAR } from "./constants.js";
import { testnetUsdc } from "./sponsor.js";

type Op = Transaction["operations"][number];

// Shape of a parsed contract call in this SDK version.
interface InvokeContract {
  type: string;
  invokeContract?: {
    contractAddress: { type: string; contractId?: { value: Uint8Array } };
    functionName: { bytes: Uint8Array };
  };
}

export class SponsorPolicyError extends Error {}

export interface SponsorLimits {
  maxFeeStroops: number; // per classic transaction
  maxInvokeFeeStroops: number; // per contract call, resource fee included
  dailyBudgetStroops: number; // mints, escrow calls and payments, all users
  perClientPerHour: number; // mints and escrow calls
  sweepPerHour: number; // retries of burns already on record, all users
  accountsPerClientPerDay: number;
  accountBudgetStroops: number; // new accounts, all users, kept apart so opens can't use up mints
}

export const DEFAULT_LIMITS: SponsorLimits = {
  maxFeeStroops: 200_000, // 0.02 XLM
  maxInvokeFeeStroops: 50_000_000, // 5 XLM
  dailyBudgetStroops: 2_000_000_000, // 200 XLM
  perClientPerHour: 15,
  sweepPerHour: 60,
  accountsPerClientPerDay: 3,
  accountBudgetStroops: 1_500_000_000, // 150 XLM, about 150 accounts
};

const RESERVE_STROOPS = 10_000_000; // 0.5 XLM base reserve per sponsored entry
export type SponsorKind = "account" | "invoke" | "payment";
/** Payment fee bumps are small, so only the day's budget limits them. Accounts have their own daily cap. */
export const countsPerHour = (kind: SponsorKind) => kind === "invoke";

/** Stroops a sponsored action costs: the fee, plus account and trustline reserves when opening. */
export const sponsorCost = (kind: SponsorKind, feeStroops: number) =>
  feeStroops + (kind === "account" ? 2 * RESERVE_STROOPS : 0);

/** Anything that can charge a sponsored action. Throws SponsorPolicyError when over a limit. */
export interface Meter {
  charge(clientId: string, kind: SponsorKind, feeStroops: number, perHour?: number): void | Promise<void>;
}
function fail(why: string): never {
  throw new SponsorPolicyError(why);
}

/** The account-opening transaction is the only shape the sponsor signs as source. */
export function checkSponsoredAccountTx(tx: Transaction, sponsor: string, limits = DEFAULT_LIMITS): string {
  if (tx.source !== sponsor) fail("sponsor is not the source");
  if (Number(tx.fee) > limits.maxFeeStroops) fail("fee over cap");
  const ops: Op[] = tx.operations;
  if (ops.length !== 4) fail("unexpected operations");
  const [begin, create, trust, end] = ops;
  if (begin.type !== "beginSponsoringFutureReserves" || begin.source) fail("bad sponsorship start");
  const user = begin.sponsoredId;
  if (!StrKey.isValidEd25519PublicKey(user) || user === sponsor) fail("bad sponsored account");
  if (
    create.type !== "createAccount" ||
    create.source ||
    create.destination !== user ||
    Number(create.startingBalance) !== 0
  )
    fail("bad account creation");
  if (
    trust.type !== "changeTrust" ||
    trust.source !== user ||
    !("code" in trust.line) ||
    !trust.line.equals(testnetUsdc())
  )
    fail("trustline is not testnet USDC");
  if (end.type !== "endSponsoringFutureReserves" || end.source !== user) fail("bad sponsorship end");
  return user;
}

/** Fee-bump of a user's mint_and_forward call: the only other thing the sponsor pays for. */
export function checkSponsoredInvoke(tx: Transaction, limits = DEFAULT_LIMITS) {
  if (Number(tx.fee) > limits.maxInvokeFeeStroops) fail("fee over cap");
  const ops: Op[] = tx.operations;
  const op = ops[0];
  if (ops.length !== 1 || op.type !== "invokeHostFunction") return fail("unexpected operations");
  const fn = op.func as unknown as InvokeContract;
  const call = fn.type === "hostFunctionTypeInvokeContract" ? fn.invokeContract : undefined;
  const id = call?.contractAddress.contractId?.value;
  if (!call || !id) return fail("not a contract call");
  const target = StrKey.encodeContract(Uint8Array.from(id));
  const name = new TextDecoder().decode(call.functionName.bytes);
  if (target !== STELLAR.cctpForwarder || name !== "mint_and_forward") fail("only mint_and_forward is sponsored");
}

const MEMO_TYPES = new Set(["text", "id", "hash"]);

/** A user's USDC payment to a listed payout partner: the only user transaction the sponsor fee-bumps. */
export function checkSponsoredPayment(tx: Transaction, payees: ReadonlySet<string>, sponsor: string) {
  const ops: Op[] = tx.operations;
  const op = ops[0];
  if (ops.length !== 1 || op.type !== "payment") return fail("unexpected operations");
  if (tx.source === sponsor || (op.source && op.source !== tx.source)) fail("payment must come from the user");
  if (!("code" in op.asset) || !op.asset.equals(testnetUsdc())) fail("only testnet USDC is sponsored");
  if (!payees.has(op.destination)) fail("unknown payee");
  const amount = Number(op.amount);
  if (!(amount > 0 && amount <= 5000)) fail("amount out of range");
  if (!MEMO_TYPES.has(tx.memo.type)) fail("payout memo required");
  return { user: tx.source, destination: op.destination, amount: op.amount };
}

/** Per-client hourly limit and a shared daily budget. In memory, so one instance per relayer. */
export class SponsorMeter implements Meter {
  private hits = new Map<string, number[]>();
  private opens = new Map<string, number[]>();
  private day = "";
  private spent = 0;
  private accountsSpent = 0;
  private readonly limits: SponsorLimits;
  private readonly now: () => number;
  constructor(limits = DEFAULT_LIMITS, now = () => Date.now()) {
    this.limits = limits;
    this.now = now;
  }

  /** Throws if this client or the day is over its limit; otherwise records the spend. */
  charge(clientId: string, kind: SponsorKind, feeStroops: number, perHour = this.limits.perClientPerHour) {
    const t = this.now();
    const today = new Date(t).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.spent = 0;
      this.accountsSpent = 0;
    }
    const cost = sponsorCost(kind, feeStroops);
    if (kind === "account") {
      const opened = (this.opens.get(clientId) ?? []).filter((h) => t - h < 86_400_000);
      if (opened.length >= this.limits.accountsPerClientPerDay) fail("rate limited");
      if (this.accountsSpent + cost > this.limits.accountBudgetStroops) fail("daily budget spent");
      this.opens.set(clientId, [...opened, t]);
      this.accountsSpent += cost;
      return;
    }
    const recent = (this.hits.get(clientId) ?? []).filter((h) => t - h < 3_600_000);
    const counted = countsPerHour(kind);
    if (counted && recent.length >= perHour) fail("rate limited");
    if (this.spent + cost > this.limits.dailyBudgetStroops) fail("daily budget spent");
    if (counted) recent.push(t);
    this.hits.set(clientId, recent);
    this.spent += cost;
  }

  get spentToday() {
    return this.spent;
  }

  get accountsSpentToday() {
    return this.accountsSpent;
  }
}
