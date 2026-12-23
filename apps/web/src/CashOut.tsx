import { useEffect, useMemo, useRef, useState } from "react";
import { units6ToString } from "@cashout/core/src/amount";
import type { Bank } from "@cashout/core/src/p2pClient";
import {
  SOURCE_DOMAIN,
  bridgeTime,
  runCashOut,
  runP2p,
  stagesFor,
  type SourceKind,
  type StageId,
} from "./services/flow";
import { lastSendStore } from "./services/lastSend";
import { fundingFor } from "./services/flow";
import { anotherSend, heldForm } from "./services/heldForm";
import { STANDARD_PLAN, planBridge, type BridgeFees, type BridgePlan } from "@cashout/core/src/bridgeFee";
import { FeeInfo } from "./FeeInfo";
import { cashOutStep, steps } from "./stages";
import { userMessage } from "./errors";
import { reportError } from "./services/report";
import { WalletLine } from "./ConnectWallet";
import {
  chainFor,
  fits,
  openPicker,
  setSource,
  useNeedsWallet,
  useWallet as useConnected,
  onConnect,
} from "./wallets/session";
import { last4, liveVault, type Recipient } from "./services/recipients";
import { ChainLogo } from "./ChainLogo";
import { SpeedResult } from "./SpeedBunny";
import { ranFast, transferTiming, type StageTimes } from "./services/timing";
import { FEE_BPS, PAYOUT_DETAIL, ROUTES, type Route } from "./routes";
import { RATES_AS_OF, amountOutMinor } from "@cashout/core/src/testRates";
import { CHAINS, explorerUrl, type SourceChain } from "./chains";
import { TxLink } from "./TxLink";
import { LowUsdcError } from "./userError";
import { RunError } from "./RunError";
import { UpdateBar } from "./UpdateBar";
import { useNewVersion } from "./newVersion";
import { beforeReload, fresh } from "./staleChunk";
import { pageDraft, saveDraft } from "./draft";
import {
  TEST_ACCOUNT,
  accountError,
  accountExample,
  accountHint,
  amountError,
  defaultAmount,
  heldAmountError,
  heldPayout,
  heldUnits,
  ngnLimitNote,
  feeFor,
  formatFee,
  formatUsdc,
  normalizeAccount,
  parseUsdc,
} from "./validate";

type Step = "form" | "review" | "track";
type StepId = "details" | "send" | "approve" | "lock" | "payout";
type Source = Omit<SourceChain, "kind"> & { kind: SourceKind };
const HELD: Source = { id: "held", label: "your PinkBunny account", wallet: "PinkBunny", kind: "held" };
const chainLabel = (id?: string) => CHAINS.find((c) => c.id === id)?.label;
type Funding = { units: bigint; chain: string; use: bigint; burn: bigint };

const stepLabel = (id: StepId, c: Source, p2p: boolean) =>
  ({
    details: "Add your payout details",
    approve: `Approve the payment in ${c.wallet}`,
    send: `Send USDC from ${c.label}`,
    lock: "Lock your USDC in the escrow",
    payout: p2p ? "A liquidity provider pays your bank" : "Cash sent to your account",
  })[id];

interface Run {
  stages: StageId[];
  at: number;
  note: string;
  error: string;
  faucet?: boolean;
  detailsUrl: string;
  done: boolean;
  p2p: boolean;
  confirming: boolean;
  times: StageTimes;
  endAt?: number;
  fast: boolean;
  held: boolean;
  txs: { where: string; hash: string }[];
}
type P2pOptions = { open: boolean; banks: Bank[] } | "failed";

export interface Preset {
  amount?: string;
  routeId?: string;
  chainId?: string;
  /** The embedding app fixes the amount and payout route. */
  lock?: boolean;
}
export type CashOutEvent = { event: "stage"; stage: StageId } | { event: "done" } | { event: "error" };

export function CashOut({
  preset = {},
  startChain,
  onEvent,
}: {
  preset?: Preset;
  /** The chain to start on, which people can still change. */
  startChain?: string;
  onEvent?: (e: CashOutEvent) => void;
}) {
  // A reload for a new version brings the form back as it was.
  const [draft] = useState(() => pageDraft());
  const [chainId, setChainId] = useState(
    CHAINS.some((c) => c.id === preset.chainId)
      ? preset.chainId!
      : draft?.chainId && CHAINS.some((c) => c.id === draft.chainId)
        ? draft.chainId
        : (startChain ?? CHAINS[0].id),
  );
  const [routeId, setRouteId] = useState(
    ROUTES.some((r) => r.id === preset.routeId)
      ? preset.routeId!
      : !preset.lock && draft?.routeId && ROUTES.some((r) => r.id === draft.routeId)
        ? draft.routeId
        : ROUTES[0].id,
  );
  const [amount, setAmount] = useState(
    preset.amount ??
      (draft?.amount && parseUsdc(draft.amount) !== null
        ? draft.amount
        : defaultAmount(ROUTES.find((r) => r.id === routeId)!.currency)),
  );
  const [account, setAccount] = useState(draft?.account ?? "");
  const [step, setStep] = useState<Step>("form");
  const [run, setRun] = useState<Run | null>(null);
  const [bankCode, setBankCode] = useState(draft?.bankCode ?? "");
  const [p2p, setP2p] = useState<P2pOptions | null>(null);
  // undefined while Circle's fees load, null when they could not be read.
  const [fees, setFees] = useState<BridgeFees | null>();
  // USDC left on this device's account by an earlier cash-out, or "resuming" while a burn finishes.
  // null while it is read again after a payout, so the banner never shows a spent balance.
  const [waiting, setWaiting] = useState<number | "resuming" | null>(0);
  const arrived = useRef<(() => void) | null>(null);
  const askedP2p = useRef(false);
  // Paying out USDC already on the device account instead of sending more.
  const [fromHeld, setFromHeld] = useState(false);
  const newer = useNewVersion();
  const restored = !!draft;
  // Keep the form when the page reloads for a new version. Waiting USDC is offered again after the reload.
  const form = useRef({ chainId, routeId, amount, account, bankCode, fromHeld });
  useEffect(() => {
    form.current = { chainId, routeId, amount, account, bankCode, fromHeld };
  });
  useEffect(
    () =>
      beforeReload(() => {
        const f = form.current;
        saveDraft({
          chainId: f.chainId,
          routeId: f.routeId,
          amount: f.fromHeld ? undefined : f.amount,
          account: f.account,
          bankCode: f.bankCode || undefined,
        });
      }),
    [],
  );
  const route = ROUTES.find((r) => r.id === routeId)!;
  const chain: Source = fromHeld ? HELD : CHAINS.find((c) => c.id === chainId)!;
  // What the review found on the device account for a wallet send. Decided once, then checked again at confirm.
  const [funding, setFunding] = useState<Funding | null>(null);
  const [fundsChanged, setFundsChanged] = useState(false);
  const typed = parseUsdc(amount) ?? 0n;
  const bridgePlan = useMemo(
    () => (chain.kind === "bridge" ? planBridge(fees ?? null, SOURCE_DOMAIN[chain.id], typed) : STANDARD_PLAN),
    [chain, fees, typed],
  );
  const fundingOk = funding !== null && funding.units === typed && funding.chain === chain.id;
  const covered = chain.kind === "bridge" && fundingOk && funding.burn === 0n;
  const partial = chain.kind === "bridge" && fundingOk && funding.burn > 0n && funding.use > 0n;
  // When the waiting USDC covers the payout, nothing crosses a chain: it runs as a payout of waiting USDC.
  const source: Source = covered ? HELD : chain;
  const needsWallet = useNeedsWallet(chainId) && !fromHeld;
  const { connected } = useConnected();
  useEffect(() => void setSource(chainId), [chainId]);
  // A newly connected wallet picks the chain it sends from. People can still change it after.
  useEffect(
    () =>
      onConnect((c) => {
        if (!preset.lock && !preset.chainId) setChainId((cur) => (fits(c, cur) ? cur : chainFor(c.kind)));
      }),
    [preset.lock, preset.chainId],
  );
  const [saved, setSaved] = useState<Recipient[]>([]);
  useEffect(() => {
    liveVault()
      .then((v) => v.load())
      .then(setSaved, () => setSaved([]));
  }, []);
  const vault = (f: (v: Awaited<ReturnType<typeof liveVault>>) => Promise<Recipient[]>) =>
    liveVault()
      .then(f)
      .then(setSaved, () => undefined);
  const fillSaved = (r: Recipient) => {
    const to = ROUTES.find((x) => x.id === r.routeId);
    if (!to) return;
    pickRoute(to);
    setAccount(r.account);
    if (r.bankCode) setBankCode(r.bankCode);
  };

  useEffect(() => {
    if (!route.p2p || !route.anchor || askedP2p.current) return;
    askedP2p.current = true;
    fresh(() => import("./services/anchor"))
      .then((a) => a.p2pOptions(route.anchor!))
      .then(setP2p, () => setP2p("failed"));
  }, [route]);
  useEffect(() => {
    fresh(() => import("./services/relayer"))
      .then((r) => r.bridgeFees())
      .then(setFees, () => setFees(null));
  }, []);
  useEffect(() => {
    if (preset.lock) return;
    fresh(() => import("./services/waiting"))
      .then((w) => w.waitingUsdc(() => setWaiting("resuming")))
      .then(setWaiting, () => setWaiting(0));
  }, [preset.lock]);
  const banks = typeof p2p === "object" && p2p ? p2p.banks : [];
  const p2pOpen = typeof p2p === "object" && !!p2p?.open;

  const q = useMemo(() => {
    const units = covered ? funding!.use : typed;
    const domain = SOURCE_DOMAIN[source.id];
    const plan = source.kind === "bridge" ? bridgePlan : STANDARD_PLAN;
    const net = units > plan.maxFee ? units - plan.maxFee : 0n;
    const fee = plan.maxFee + feeFor(net, FEE_BPS);
    const full = amountOutMinor(units6ToString(net), route.currency) / 100;
    const capped = route.testCap !== undefined && full > route.testCap;
    const fastPct = plan.fast ? (fees?.fast[domain] ?? 0) / 10_000 : 0;
    return {
      units,
      plan,
      fee,
      fastPct,
      full,
      capped,
      receive: capped ? route.testCap! : full,
      chain: source.kind === "bridge" ? source.id : undefined,
      loading: source.kind === "bridge" && fees === undefined,
    };
  }, [typed, covered, funding, route, source, bridgePlan, fees]);
  const heldNow = fromHeld && typeof waiting === "number" ? waiting : null;
  const amountErr =
    heldNow === null ? amountError(amount, route.currency) : heldAmountError(amount, route.currency, heldNow);
  const [open, setOpen] = useState(false);
  const pickRoute = (r: Route) => {
    setRouteId(r.id);
    setOpen(false);
    if (heldNow !== null) setAmount(units6ToString(heldPayout(heldNow, r.currency)));
    else if (!preset.lock && amountError(amount, r.currency)) setAmount(defaultAmount(r.currency));
  };
  const accountErr = accountError(route.currency, account);
  const bankErr = route.p2p && banks.length && !banks.some((b) => b.code === bankCode) ? "Pick your bank" : "";
  const valid = !amountErr && !accountErr && !bankErr;

  const [last, setLast] = useState(() => lastSendStore().load());
  const spent = useRef({ before: 0, used: 0 });
  const reads = useRef(0);
  /** Fills the form from the last unfinished cash-out and pays it out with the waiting USDC. */
  const finishHeld = () => {
    if (typeof waiting !== "number" || waiting <= 0) return;
    const f = heldForm(waiting, last, route);
    setRouteId(f.routeId);
    setAmount(f.amount);
    setAccount(f.account);
    if (f.bankCode) setBankCode(f.bankCode);
    if (f.chainId && CHAINS.some((c) => c.id === f.chainId)) setChainId(f.chainId);
    setFromHeld(true);
    if (f.review) setStep("review");
  };
  const useWallet = () => {
    setFromHeld(false);
    setAmount(defaultAmount(route.currency));
  };

  /** Reads the waiting USDC now and works out what a wallet send of this amount would really spend. */
  const fundingNow = async (): Promise<Funding | null> => {
    if (chain.kind !== "bridge") return null;
    const w = await fresh(() => import("./services/waiting"));
    const held = heldUnits(await w.waitingUsdc().catch(() => 0));
    if (held === 0n) return null;
    return { units: typed, chain: chain.id, ...fundingFor(held, typed, bridgePlan.maxFee) };
  };
  const toReview = async () => {
    setFundsChanged(false);
    setFunding(await fundingNow());
    setStep("review");
  };
  /** Checks the waiting USDC again at confirm. A change goes back to the review instead of switching source. */
  const sameFunding = async () => {
    if (chain.kind !== "bridge") return true;
    const now = await fundingNow();
    const was = fundingOk ? funding : null;
    if ((now?.use ?? 0n) === (was?.use ?? 0n) && (now?.burn ?? 0n) === (was?.burn ?? 0n)) return true;
    setFunding(now);
    setFundsChanged(true);
    setStep("review");
    return false;
  };
  /** After a run, the banner shows what still waits, and the last send stays on record while any does. */
  const afterPayout = async () => {
    const id = ++reads.current;
    const { before, used } = spent.current;
    const left = await fresh(() => import("./services/waiting"))
      .then((w) => w.waitingAfter(before, used, () => w.waitingUsdc()))
      .catch(() => 0);
    if (id !== reads.current) return;
    if (left <= 0) lastSendStore().clear();
    setLast(lastSendStore().load());
    setWaiting(left);
  };
  const markSpend = () => {
    const before = typeof waiting === "number" ? waiting : 0;
    const used = fromHeld ? q.units : covered || partial ? funding!.use : 0n;
    spent.current = { before, used: Number(used) / 1e6 };
  };
  const sendAnother = () => {
    const next = anotherSend(fromHeld, amount, route.currency);
    setFromHeld(next.fromHeld);
    setAmount(next.amount);
    setFunding(null);
    setFundsChanged(false);
    setWaiting(null);
    if (run?.error) spent.current = { ...spent.current, used: 0 };
    setStep("form");
    void afterPayout();
  };

  const remember = () => {
    if (source.kind === "bridge")
      lastSendStore().save({
        chain: chain.id,
        routeId,
        account: normalizeAccount(account),
        bankCode: bankCode || undefined,
      });
  };

  async function startP2p() {
    if (!(await sameFunding())) return;
    markSpend();
    remember();
    const stages = stagesFor(source.kind, true);
    setRun({
      stages,
      at: 0,
      note: "",
      error: "",
      detailsUrl: "",
      done: false,
      p2p: true,
      confirming: false,
      times: {},
      fast: false,
      held: false,
      txs: [],
    });
    setStep("track");
    const update = (u: Partial<Run>) => setRun((r) => (r ? { ...r, ...u } : r));
    const stamp = (id: StageId) => setRun((r) => (r ? { ...r, times: { [id]: Date.now(), ...r.times } } : r));
    let current: StageId | undefined;
    try {
      const { liveDeps } = await fresh(() => import("./services/live"));
      await runP2p(
        {
          chain: source,
          anchor: route.anchor!,
          amount: units6ToString(q.units),
          plan: q.plan,
          expectBurn: partial ? funding!.burn : undefined,
          currency: route.currency,
          account: normalizeAccount(account),
          mobile: false,
          bankCode: banks.length ? bankCode : undefined,
        },
        await liveDeps(),
        {
          stage: (id) => {
            current = id;
            stamp(id);
            update({ at: stages.indexOf(id), note: "" });
            onEvent?.({ event: "stage", stage: id });
          },
          bridged: (fast) => update({ fast }),
          held: () => update({ held: true }),
          tx: (where, hash) => setRun((r) => (r ? { ...r, txs: [...r.txs, { where, hash }] } : r)),
          note: (note) => update({ note }),
          detailsUrl: () => undefined,
          confirmArrival: () =>
            new Promise<void>((ok) => {
              arrived.current = ok;
              update({ confirming: true });
            }),
        },
      );
      update({ at: stages.length, done: true, note: "", endAt: Date.now() });
      void afterPayout();
      onEvent?.({ event: "done" });
    } catch (e) {
      reportError(e, current, chain.wallet);
      update({ error: userMessage(e, current), faucet: e instanceof LowUsdcError, confirming: false });
      onEvent?.({ event: "error" });
    }
  }

  async function start() {
    if (!route.anchor) return;
    if (route.p2p) return startP2p();
    // Opened during the click so popup blockers allow it. The anchor's page loads here once it is ready.
    const popup = window.open("about:blank", "pinkbunny-details", "popup,width=480,height=720");
    if (popup) {
      popup.opener = null;
      popup.document.title = "Payout details";
      popup.document.body.textContent = "One moment…";
    }
    if (!(await sameFunding())) {
      popup?.close();
      return;
    }
    markSpend();
    remember();
    const stages = stagesFor(source.kind);
    setRun({
      stages,
      at: 0,
      note: "",
      error: "",
      detailsUrl: "",
      done: false,
      p2p: false,
      confirming: false,
      times: {},
      fast: false,
      held: false,
      txs: [],
    });
    setStep("track");
    const update = (u: Partial<Run>) => setRun((r) => (r ? { ...r, ...u } : r));
    const stamp = (id: StageId) => setRun((r) => (r ? { ...r, times: { [id]: Date.now(), ...r.times } } : r));
    let current: StageId | undefined;
    try {
      const { liveDeps } = await fresh(() => import("./services/live"));
      await runCashOut(
        {
          chain: source,
          anchor: route.anchor,
          amount: units6ToString(q.units),
          plan: q.plan,
          expectBurn: partial ? funding!.burn : undefined,
          currency: route.currency,
          account: normalizeAccount(account),
          mobile: route.rail === "Mobile money",
          popup,
        },
        await liveDeps(),
        {
          stage: (id) => {
            current = id;
            stamp(id);
            update({ at: stages.indexOf(id), note: "" });
            onEvent?.({ event: "stage", stage: id });
          },
          bridged: (fast) => update({ fast }),
          held: () => update({ held: true }),
          tx: (where, hash) => setRun((r) => (r ? { ...r, txs: [...r.txs, { where, hash }] } : r)),
          note: (note) => update({ note }),
          detailsUrl: (detailsUrl) => update({ detailsUrl }),
        },
      );
      update({ at: stages.length, done: true, note: "", endAt: Date.now() });
      void afterPayout();
      onEvent?.({ event: "done" });
    } catch (e) {
      reportError(e, current, chain.wallet);
      popup?.close();
      update({ error: userMessage(e, current), faucet: e instanceof LowUsdcError });
      onEvent?.({ event: "error" });
    }
  }

  const timing = run?.endAt ? transferTiming(run.times, run.endAt) : null;
  const busy = step === "track" && !!run && !run.done && !run.error;

  return (
    <>
      {newer && !busy && <UpdateBar />}
      {restored && step === "form" && <p className="held">PinkBunny was updated. Your details are still here.</p>}
      {step === "form" && (
        <form
          className="cashout-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !needsWallet) void toReview();
          }}
        >
          {!fromHeld && (
            <Waiting held={waiting} from={last ? (chainLabel(last.chain) ?? "") : undefined} onFinish={finishHeld} />
          )}
          {!fromHeld && !preset.lock && saved.length > 0 && (
            <div className="saved">
              <span>Send again</span>
              <div className="chips">
                {saved.map((r) => (
                  <span key={r.id} className="saved-one">
                    <button type="button" className="chip" onClick={() => fillSaved(r)}>
                      {savedLabel(r)}
                    </button>
                    <button
                      type="button"
                      className="drop"
                      aria-label={`Remove ${savedLabel(r)}`}
                      onClick={() => void vault((v) => v.remove(r.id))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
          <fieldset>
            <legend className="head">Send from</legend>
            {fromHeld ? (
              <p className="held">
                Your waiting USDC{last && chainLabel(last.chain) ? ` from ${chainLabel(last.chain)}` : ""} on your
                PinkBunny account.{" "}
                <button type="button" className="link" onClick={useWallet}>
                  Send from a wallet instead
                </button>
              </p>
            ) : (
              <div className="chips">
                {CHAINS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`chip ${c.id === chainId ? "on" : ""}`}
                    aria-pressed={c.id === chainId}
                    onClick={() => setChainId(c.id)}
                  >
                    <ChainLogo id={c.id} />
                    {c.label}
                  </button>
                ))}
              </div>
            )}
            {!fromHeld && <WalletLine chainId={chainId} />}
          </fieldset>
          <label>
            <span className="head">Amount</span>
            <div className="field">
              <input
                inputMode="decimal"
                maxLength={19}
                value={amount}
                aria-invalid={!!amountErr}
                readOnly={preset.lock}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              />
              <span>USDC on {chain.label}</span>
            </div>
            {amount && amountErr && <small className="err">{amountErr}</small>}
            {heldNow !== null && !amountErr && (parseUsdc(amount) ?? 0n) < heldUnits(heldNow) && (
              <small>The rest of your {formatUsdc(heldUnits(heldNow))} USDC stays waiting.</small>
            )}
            {heldNow === null && route.currency === "NGN" && !amountErr && <small>{ngnLimitNote}</small>}
            {chain.kind === "native" && <small>Holding XLM? It's swapped to USDC in the same transaction.</small>}
          </label>
          <fieldset>
            <legend className="head">Select bank or payout method</legend>
            {preset.lock ? (
              <div className="route on">
                <RouteBody r={route} />
              </div>
            ) : !open ? (
              <button type="button" className="route on picker" aria-expanded="false" onClick={() => setOpen(true)}>
                <RouteBody r={route} />
                <svg className="chevron" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                </svg>
              </button>
            ) : (
              ROUTES.map((r) => (
                <label key={r.id} className={`route ${r.id === routeId ? "on" : ""}`}>
                  <input
                    type="radio"
                    name="route"
                    checked={r.id === routeId}
                    onChange={() => pickRoute(r)}
                    onClick={() => setOpen(false)}
                  />
                  <RouteBody r={r} />
                </label>
              ))
            )}
            <small className="how-paid">
              <FeeInfo amount="How payouts work" label="How payouts work" detail={PAYOUT_DETAIL} />
            </small>
          </fieldset>
          <label>
            <span className="head">{route.rail === "Mobile money" ? "Mobile money number" : "Account number"}</span>
            <div className="field">
              <input
                value={account}
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!!account && !!accountErr}
                onChange={(e) => setAccount(e.target.value)}
                placeholder={accountExample(route.currency)}
              />
            </div>
            {account && accountErr ? (
              <small className="err">{accountErr}</small>
            ) : (
              <small>
                Enter {accountHint(route.currency)}.
                {TEST_ACCOUNT[route.currency] && (
                  <>
                    {" "}
                    Testing?{" "}
                    <button
                      type="button"
                      className="link"
                      onClick={() => setAccount(TEST_ACCOUNT[route.currency]!.account)}
                    >
                      Use {TEST_ACCOUNT[route.currency]!.account}
                      {TEST_ACCOUNT[route.currency]!.bank ? ` at ${TEST_ACCOUNT[route.currency]!.bank}` : ""}
                    </button>{" "}
                    or your own test account.
                  </>
                )}
              </small>
            )}
          </label>
          {route.p2p && banks.length > 0 && (
            <label>
              <span className="head">Bank</span>
              <div className="field">
                <select required value={bankCode} onChange={(e) => setBankCode(e.target.value)}>
                  <option value="">Choose your bank</option>
                  {banks.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </label>
          )}
          <Quote q={q} route={route} receive={amountErr ? 0 : q.receive} />
          {needsWallet ? (
            <button type="button" onClick={() => openPicker()}>
              Connect wallet
            </button>
          ) : (
            <button disabled={!valid || q.loading}>Continue</button>
          )}
        </form>
      )}

      {step === "review" && (
        <div>
          <h2>Check and confirm</h2>
          <dl>
            <dt>You get</dt>
            <dd>
              <b>about {money(q.receive, route.currency)}</b>
            </dd>
            <dt>To</dt>
            <dd>
              {route.label}, {route.p2p && bankCode ? `${banks.find((b) => b.code === bankCode)?.name}, ` : ""}
              {normalizeAccount(account)}
            </dd>
            <dt>You send</dt>
            <dd>
              {partial ? formatUsdc(funding!.burn) : formatUsdc(q.units)} USDC on {source.label}
            </dd>
            <dt>Fee</dt>
            <dd>
              <Fee q={q} />
            </dd>
          </dl>
          {covered && (
            <p className="held">
              Using the USDC already on your PinkBunny account. Nothing leaves {connected?.name ?? chain.wallet}.
            </p>
          )}
          {partial && (
            <p className="held">
              Using {formatUsdc(funding!.use)} USDC already on your PinkBunny account and {formatUsdc(funding!.burn)}{" "}
              USDC from {connected?.name ?? chain.wallet}.
            </p>
          )}
          {fundsChanged && (
            <p className="err">
              Your waiting USDC changed, so the amounts above are new. Check them and confirm again.
            </p>
          )}
          {route.p2p && (
            <p>
              Your USDC is locked in an escrow until you confirm the money arrived. If no one pays within an hour, it
              comes back to you.
            </p>
          )}
          {route.anchor && (!route.p2p || p2pOpen) ? (
            <button onClick={start}>
              {source.kind === "held" ? "Pay out now" : `Confirm in ${connected?.name ?? chain.wallet}`}
            </button>
          ) : (
            <p className="err">
              {p2p === null
                ? "Checking the escrow…"
                : "The P2P route is not open on testnet yet. Pick another payout for now."}
            </p>
          )}
          <button className="ghost" onClick={() => setStep("form")}>
            Back
          </button>
        </div>
      )}

      {step === "track" && run && (
        <div>
          {run.done ? (
            <div className="alert">
              <span>Money sent</span>
              <strong>{money(q.receive, route.currency)}</strong>
              <p>
                To {route.label} {last4(account)}
              </p>
              <small>
                From {formatUsdc(q.units)} USDC on {source.label}
                {run.endAt
                  ? ` at ${new Date(run.endAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : ""}
              </small>
            </div>
          ) : (
            <h2>{run.error ? "Stopped" : "On its way"}</h2>
          )}
          {run.done && timing && (
            <SpeedResult
              timing={timing}
              fast={ranFast(run.fast, chain.kind)}
              held={run.held}
              arrived={run.p2p ? "Paid to your bank" : "Payout sent"}
            />
          )}
          {run.done && route.simulated && (
            <p className="sim">
              Testnet {route.currency} payouts are simulated, so your USDC went to PinkBunny and no {route.currency} was
              sent.
            </p>
          )}
          {run.done && (
            <SaveAccount
              saved={saved.some((r) => r.routeId === route.id && r.account === normalizeAccount(account))}
              onSave={() =>
                void vault((v) =>
                  v.add({
                    routeId: route.id,
                    account: normalizeAccount(account),
                    bankCode: route.p2p ? bankCode : undefined,
                    bankName: route.p2p ? banks.find((b) => b.code === bankCode)?.name : undefined,
                  }),
                )
              }
            />
          )}
          {run.done ? (
            <details className="more">
              <summary>Details</summary>
              <Receipt txs={run.txs} />
              <Stages run={run} chain={chain} />
            </details>
          ) : (
            <Stages run={run} chain={chain} />
          )}
          {run.note && !run.error && <p>{run.note}</p>}
          {run.detailsUrl && !run.error && run.at === run.stages.indexOf("details") && (
            <p>
              <a href={run.detailsUrl} target="_blank" rel="noopener noreferrer">
                Open the payout details
              </a>
            </p>
          )}
          {run.confirming && !run.error && !run.done && (
            <button
              onClick={() => {
                setRun((r) => (r ? { ...r, confirming: false } : r));
                arrived.current?.();
              }}
            >
              The money arrived, release the USDC
            </button>
          )}
          {run.error && <RunError error={run.error} faucet={run.faucet} />}
          {(run.done || run.error) && <button onClick={sendAnother}>Send another</button>}
        </div>
      )}
    </>
  );
}

type Q = {
  plan: BridgePlan;
  fee: bigint;
  fastPct: number;
  full: number;
  receive: number;
  capped: boolean;
  chain?: string;
  loading: boolean;
};

const feeParts = (q: Q): { amount: string; detail?: string } => {
  if (q.loading) return { amount: "Checking Circle's transfer fee…" };
  const circle = q.plan.fast ? `Circle's ${q.fastPct}% fast-transfer fee` : "";
  return {
    amount: formatFee(q.fee),
    detail: `PinkBunny's 0.5%${circle ? ` plus ${circle}` : ""}. We cover Stellar fees on sends from Solana, Base and Ethereum.`,
  };
};
const Fee = ({ q }: { q: Q }) => <FeeInfo {...feeParts(q)} />;

function Quote({ q, route, receive }: { q: Q; route: Route; receive: number }) {
  const cur = route.currency;
  const arrives =
    !q.chain || q.loading
      ? ""
      : q.plan.fast
        ? ` Reaches Stellar in ${bridgeTime(q.plan, q.chain)}.`
        : ` Fast transfer is unavailable right now, so this uses a standard transfer and reaches Stellar in ${bridgeTime(q.plan, q.chain)}.`;
  const note = q.capped
    ? `Test payouts send at most ${fmt(route.testCap!)} ${cur}. At the reference rate this would be ${fmt(q.full)} ${cur}.`
    : `Reference rate 1 USDC = ${fmt(route.testRate)} ${cur} (${RATES_AS_OF}), fixed for testnet.`;
  return (
    <div className="quote">
      <span>You get</span>
      <strong className="get">{money(receive, cur)}</strong>
      <span>Fee</span>
      <Fee q={q} />
      <small>
        {note}
        {arrives}
      </small>
    </div>
  );
}
const SYMBOL: Record<string, string> = { NGN: "₦", GHS: "₵", TRY: "₺", USD: "$" };
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const money = (n: number, cur: string) => (SYMBOL[cur] ? `${SYMBOL[cur]}${fmt(n)}` : `${fmt(n)} ${cur}`);

const PLACE: Record<string, string> = { solana: "Solana", base: "Base", ethereum: "Ethereum", stellar: "Stellar" };

function Receipt({ txs }: { txs: Run["txs"] }) {
  const links = txs.flatMap(({ where, hash }) => {
    const href = explorerUrl(where, hash);
    return href ? [{ href, label: where === "stellar" ? "Paid on Stellar" : `Sent on ${PLACE[where] ?? where}` }] : [];
  });
  if (!links.length) return null;
  return (
    <p className="txlinks">
      {links.map((l) => (
        <TxLink key={l.href} href={l.href}>
          {l.label}
        </TxLink>
      ))}
    </p>
  );
}

function Stages({ run, chain }: { run: Run; chain: Source }) {
  return (
    <ol className="stages">
      {steps(run.stages, run.at, (id) => cashOutStep(id, chain.kind === "native") as StepId).map(({ key, state }) => (
        <li key={key} className={state === "now" && run.error ? "" : state}>
          {stepLabel(key, chain, run.p2p)}
        </li>
      ))}
    </ol>
  );
}

/** One payout option: its currency mark, name and how it pays. */
const RouteBody = ({ r }: { r: Route }) => (
  <>
    <span className="badge" aria-hidden>
      {SYMBOL[r.currency] ?? r.currency.slice(0, 1)}
    </span>
    <span>
      <b>{r.label}</b>
      <small>
        {r.currency} · {r.via}
        {r.simulated && <em> Simulated on testnet.</em>}
      </small>
    </span>
  </>
);

/** A clear secondary button that turns into a saved mark once the account is stored. */
export function SaveAccount({ saved, onSave }: { saved: boolean; onSave: () => void }) {
  return (
    <button type="button" className="save" onClick={onSave} disabled={saved} aria-pressed={saved}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        {saved ? (
          <path
            d="M5 12.5l4.5 4.5L19 7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <path d="M7 4h10v16l-5-3.5L7 20z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        )}
      </svg>
      {saved ? "Saved" : "Save this account for next time"}
    </button>
  );
}

const savedLabel = (r: Recipient) => {
  const route = ROUTES.find((x) => x.id === r.routeId);
  return `${r.bankName ?? route?.label ?? "Account"} ${last4(r.account)}`;
};

/** `from` is the chain of an unfinished cash-out ("" when unknown); undefined means none is on record. */
export function Waiting({
  held,
  from,
  onFinish,
}: {
  held: number | "resuming" | null;
  from?: string;
  onFinish?: () => void;
}) {
  if (held === "resuming") return <p className="waiting">Finishing your last transfer…</p>;
  if (held === null || held <= 0) return null;
  const amt = Math.floor(held * 1e4) / 1e4;
  return (
    <div className="waiting">
      <p>
        {from === undefined
          ? `${amt} USDC from an earlier send is on your PinkBunny account.`
          : `${amt} USDC from your ${from ? `${from} ` : ""}send reached Stellar, but the payout didn't finish. It's safe on your PinkBunny account.`}
      </p>
      {onFinish && (
        <button type="button" className="small" onClick={onFinish}>
          {from === undefined ? "Cash it out" : "Finish the payout"}
        </button>
      )}
    </div>
  );
}
