import { useMemo, useState } from "react";
import { APP_NAME, TAGLINE } from "./brand";
import { BunnyMark } from "./BunnyMark";
import { FEE_BPS, ROUTES } from "./routes";
import { Illustration } from "./Illustration";

type Step = "form" | "review" | "track";
const STAGES = [
  "USDC leaves your Solana wallet",
  "Circle confirms the transfer",
  "USDC arrives on Stellar",
  "Payout sent to your account",
];

export default function App() {
  const [amount, setAmount] = useState("25");
  const [routeId, setRouteId] = useState(ROUTES[0].id);
  const [account, setAccount] = useState("");
  const [step, setStep] = useState<Step>("form");
  const [stage, setStage] = useState(0);
  const route = ROUTES.find((r) => r.id === routeId)!;

  const q = useMemo(() => {
    const a = Number(amount) || 0;
    const fee = (a * FEE_BPS) / 10_000;
    return { a, fee, receive: (a - fee) * route.testRate };
  }, [amount, route]);
  const valid = q.a >= 1 && q.a <= 5000 && account.trim().length >= 4;

  function start() {
    setStep("track");
    setStage(0);
    // Demo timing until the live bridge is wired in.
    STAGES.forEach((_, i) => setTimeout(() => setStage(i + 1), 1400 * (i + 1)));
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
          <p>No Stellar wallet to set up. Pick where the money should land and confirm once in Phantom.</p>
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
              <label>
                You send
                <div className="field">
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
                  />
                  <span>USDC on Solana</span>
                </div>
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
                  <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="Test details only" />
                </div>
              </label>
              <Quote fee={q.fee} receive={q.receive} currency={route.currency} />
              <button disabled={!valid}>Continue</button>
            </form>
          )}

          {step === "review" && (
            <div>
              <h2>Check and confirm</h2>
              <dl>
                <dt>You send</dt>
                <dd>{q.a.toFixed(2)} USDC</dd>
                <dt>Fee</dt>
                <dd>{q.fee.toFixed(2)} USDC</dd>
                <dt>To</dt>
                <dd>
                  {route.label}, {account}
                </dd>
                <dt>They receive about</dt>
                <dd>
                  {fmt(q.receive)} {route.currency}
                </dd>
              </dl>
              <button onClick={start}>Confirm in Phantom</button>
              <button className="ghost" onClick={() => setStep("form")}>
                Back
              </button>
            </div>
          )}

          {step === "track" && (
            <div>
              <h2>{stage >= STAGES.length ? "Money sent" : "On its way"}</h2>
              <ol className="stages">
                {STAGES.map((s, i) => (
                  <li key={s} className={i < stage ? "done" : i === stage ? "now" : ""}>
                    {s}
                  </li>
                ))}
              </ol>
              {stage >= STAGES.length && <button onClick={() => setStep("form")}>Send another</button>}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function Quote({ fee, receive, currency }: { fee: number; receive: number; currency: string }) {
  return (
    <div className="quote">
      <span>Fee {fee.toFixed(2)} USDC</span>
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
