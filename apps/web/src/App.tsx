import { useMemo, useState } from "react";
import { units6ToString } from "@cashout/core/src/amount";
import { runCashOut, stagesFor, type StageId } from "./services/flow";
import { APP_NAME, TAGLINE } from "./brand";
import { BunnyMark } from "./BunnyMark";
import { FEE_BPS, ROUTES } from "./routes";
import { Illustration } from "./Illustration";
import { CHAINS, type SourceChain } from "./chains";
import { accountError, accountHint, amountError, feeFor, formatUsdc, normalizeAccount, parseUsdc } from "./validate";

type Step = "form" | "review" | "track";
const stageLabel = (id: StageId, c: SourceChain) =>
  ({
    connect: `Connect ${c.wallet}`,
    account: `Open your ${APP_NAME} Stellar account`,
    details: "Add your payout details",
    send: `Send USDC from ${c.label}`,
    bridge: "Circle moves it to Stellar",
    pay: "Pay the payout partner on Stellar",
    payout: "Payout sent to your account",
  })[id];

interface Run {
  stages: StageId[];
  at: number;
  note: string;
  error: string;
  detailsUrl: string;
  done: boolean;
}
const message = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong");

export default function App() {
  const [chainId, setChainId] = useState(CHAINS[0].id);
  const [amount, setAmount] = useState("25");
  const [routeId, setRouteId] = useState(ROUTES[0].id);
  const [account, setAccount] = useState("");
  const [step, setStep] = useState<Step>("form");
  const [run, setRun] = useState<Run | null>(null);
  const route = ROUTES.find((r) => r.id === routeId)!;
  const chain = CHAINS.find((c) => c.id === chainId)!;

  const q = useMemo(() => {
    const units = parseUsdc(amount) ?? 0n;
    const fee = feeFor(units, FEE_BPS);
    const full = (Number(units - fee) / 1e6) * route.testRate;
    const capped = route.testCap !== undefined && full > route.testCap;
    return { units, fee, capped, receive: capped ? route.testCap! : full };
  }, [amount, route]);
  const amountErr = amountError(amount);
  const accountErr = accountError(route.currency, account);
  const valid = !amountErr && !accountErr;

  async function start() {
    if (!route.anchor) return;
    // Opened during the click so popup blockers allow it. The anchor's page loads here once it is ready.
    const popup = window.open("about:blank", "pinkbunny-details", "popup,width=480,height=720");
    if (popup) {
      popup.opener = null;
      popup.document.title = "Payout details";
      popup.document.body.textContent = "Getting your payout details ready…";
    }
    const stages = stagesFor(chain.kind);
    setRun({ stages, at: 0, note: "", error: "", detailsUrl: "", done: false });
    setStep("track");
    const update = (u: Partial<Run>) => setRun((r) => (r ? { ...r, ...u } : r));
    try {
      const { liveDeps } = await import("./services/live");
      await runCashOut(
        {
          chain,
          anchor: route.anchor,
          amount: units6ToString(q.units),
          currency: route.currency,
          account: normalizeAccount(account),
          mobile: route.rail === "Mobile money",
          popup,
        },
        await liveDeps(),
        {
          stage: (id) => update({ at: stages.indexOf(id), note: "" }),
          note: (note) => update({ note }),
          detailsUrl: (detailsUrl) => update({ detailsUrl }),
        },
      );
      update({ at: stages.length, done: true, note: "" });
    } catch (e) {
      popup?.close();
      update({ error: message(e) });
    }
  }

  return (
    <div className="page">
      <header className="top">
        <BunnyMark />
        <strong>{APP_NAME}</strong>
        <span className="tag">Testnet</span>
      </header>

      <main className="grid">
        <section className="hero">
          <h1>{TAGLINE}</h1>
          <p>
            Send USDC from Solana, Base or Ethereum, or USDC and XLM from a Stellar wallet. Pick your bank or mobile
            money account and confirm once. You don't need a Stellar wallet to start.
          </p>
          <Illustration />
        </section>

        <section className="card" aria-live="polite">
          {step === "form" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (valid) setStep("review");
              }}
            >
              <fieldset>
                <legend>Send from</legend>
                <div className="chips">
                  {CHAINS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`chip ${c.id === chainId ? "on" : ""}`}
                      aria-pressed={c.id === chainId}
                      onClick={() => setChainId(c.id)}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </fieldset>
              <label>
                You send
                <div className="field">
                  <input
                    inputMode="decimal"
                    maxLength={19}
                    value={amount}
                    aria-invalid={!!amountErr}
                    onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
                  />
                  <span>USDC on {chain.label}</span>
                </div>
                {amount && amountErr && <small className="err">{amountErr}</small>}
                {chain.kind === "native" && <small>Holding XLM? It's swapped to USDC in the same transaction.</small>}
              </label>
              <fieldset>
                <legend>Where should it land?</legend>
                {ROUTES.map((r) => (
                  <label key={r.id} className={`route ${r.id === routeId ? "on" : ""}`}>
                    <input type="radio" name="route" checked={r.id === routeId} onChange={() => setRouteId(r.id)} />
                    <span>
                      <b>{r.label}</b>
                      <small>
                        {r.currency} · {r.via}
                      </small>
                    </span>
                  </label>
                ))}
              </fieldset>
              <label>
                {route.rail === "Mobile money" ? "Mobile money number" : "Account number"}
                <div className="field">
                  <input
                    value={account}
                    maxLength={40}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={!!account && !!accountErr}
                    onChange={(e) => setAccount(e.target.value)}
                    placeholder={`Test details: ${accountHint(route.currency)}`}
                  />
                </div>
                {account && accountErr && <small className="err">{accountErr}</small>}
              </label>
              <Quote fee={formatUsdc(q.fee)} receive={q.receive} currency={route.currency} capped={q.capped} />
              <button disabled={!valid}>Continue</button>
            </form>
          )}

          {step === "review" && (
            <div>
              <h2>Check and confirm</h2>
              <dl>
                <dt>You send</dt>
                <dd>
                  {formatUsdc(q.units)} USDC on {chain.label}
                </dd>
                <dt>Fee</dt>
                <dd>{formatUsdc(q.fee)} USDC</dd>
                <dt>To</dt>
                <dd>
                  {route.label}, {normalizeAccount(account)}
                </dd>
                <dt>They receive about</dt>
                <dd>
                  {fmt(q.receive)} {route.currency}
                </dd>
              </dl>
              {route.anchor ? (
                <button onClick={start}>Confirm in {chain.wallet}</button>
              ) : (
                <p className="err">The P2P route is not open on testnet yet. Pick another payout for now.</p>
              )}
              <button className="ghost" onClick={() => setStep("form")}>
                Back
              </button>
            </div>
          )}

          {step === "track" && run && (
            <div>
              <h2>{run.done ? "Money sent" : run.error ? "Stopped" : "On its way"}</h2>
              <ol className="stages">
                {run.stages.map((id, i) => (
                  <li key={id} className={i < run.at ? "done" : i === run.at && !run.error ? "now" : ""}>
                    {stageLabel(id, chain)}
                  </li>
                ))}
              </ol>
              {run.note && !run.error && <p>{run.note}</p>}
              {run.detailsUrl && !run.error && run.at === run.stages.indexOf("details") && (
                <p>
                  <a href={run.detailsUrl} target="_blank" rel="noopener noreferrer">
                    Open the payout details
                  </a>
                </p>
              )}
              {run.error && <p className="err">{run.error}</p>}
              {(run.done || run.error) && <button onClick={() => setStep("form")}>Send another</button>}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function Quote({
  fee,
  receive,
  currency,
  capped,
}: {
  fee: string;
  receive: number;
  currency: string;
  capped: boolean;
}) {
  return (
    <div className="quote">
      <span>Fee {fee} USDC</span>
      <span>
        They receive about{" "}
        <b>
          {fmt(receive)} {currency}
        </b>{" "}
        <small>{capped ? "(test payouts are capped)" : "(placeholder rate)"}</small>
      </span>
    </div>
  );
}
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
