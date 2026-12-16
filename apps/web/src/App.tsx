import { useMemo, useState } from "react";
import { APP_NAME, TAGLINE } from "./brand";
import { BunnyMark } from "./BunnyMark";
import { FEE_BPS, ROUTES } from "./routes";
import { Illustration } from "./Illustration";
import { CHAINS, type SourceChain } from "./chains";
import { accountError, accountHint, amountError, feeFor, formatUsdc, normalizeAccount, parseUsdc } from "./validate";

type Step = "form" | "review" | "track";
const stagesFor = (c: SourceChain) =>
  c.kind === "native"
    ? ["USDC leaves your Stellar wallet", "Payout partner receives it", "Payout sent to your account"]
    : [
        `USDC leaves your ${c.label} wallet`,
        "Circle confirms the transfer",
        "USDC arrives on Stellar",
        "Payout sent to your account",
      ];

export default function App() {
  const [chainId, setChainId] = useState(CHAINS[0].id);
  const [amount, setAmount] = useState("25");
  const [routeId, setRouteId] = useState(ROUTES[0].id);
  const [account, setAccount] = useState("");
  const [step, setStep] = useState<Step>("form");
  const [stage, setStage] = useState(0);
  const route = ROUTES.find((r) => r.id === routeId)!;
  const chain = CHAINS.find((c) => c.id === chainId)!;
  const stages = stagesFor(chain);

  const q = useMemo(() => {
    const units = parseUsdc(amount) ?? 0n;
    const fee = feeFor(units, FEE_BPS);
    return { units, fee, receive: (Number(units - fee) / 1e6) * route.testRate };
  }, [amount, route]);
  const amountErr = amountError(amount);
  const accountErr = accountError(route.currency, account);
  const valid = !amountErr && !accountErr;

  function start() {
    setStep("track");
    setStage(0);
    // Demo timing until the live bridge is wired in.
    stages.forEach((_, i) => setTimeout(() => setStage(i + 1), 1400 * (i + 1)));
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
              <Quote fee={formatUsdc(q.fee)} receive={q.receive} currency={route.currency} />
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
              <button onClick={start}>Confirm in {chain.wallet}</button>
              <button className="ghost" onClick={() => setStep("form")}>
                Back
              </button>
            </div>
          )}

          {step === "track" && (
            <div>
              <h2>{stage >= stages.length ? "Money sent" : "On its way"}</h2>
              <ol className="stages">
                {stages.map((s, i) => (
                  <li key={s} className={i < stage ? "done" : i === stage ? "now" : ""}>
                    {s}
                  </li>
                ))}
              </ol>
              {stage >= stages.length && <button onClick={() => setStep("form")}>Send another</button>}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function Quote({ fee, receive, currency }: { fee: string; receive: number; currency: string }) {
  return (
    <div className="quote">
      <span>Fee {fee} USDC</span>
      <span>
        They receive about{" "}
        <b>
          {fmt(receive)} {currency}
        </b>{" "}
        <small>(placeholder rate)</small>
      </span>
    </div>
  );
}
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
