import { APP_NAME, DEMO_SHOP, TAGLINE } from "./brand";
import { BunnyMark } from "./BunnyMark";
import { CashOut } from "./CashOut";
import { Illustration } from "./Illustration";

const STEPS = [
  "Send USDC from Solana, Base or Ethereum, or USDC and XLM from a Stellar wallet.",
  "It settles on Stellar in about a minute. We cover network fees and take 0.5%, plus Circle's fast-transfer fee of about 0.01%.",
  "Cash lands in your bank or mobile money account.",
];

export default function App() {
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
            Pick your bank or mobile money account and approve in your wallet. You don't need a Stellar wallet to start.
          </p>
          <Illustration />
          <ol className="how">
            {STEPS.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </section>

        <section className="card" aria-live="polite">
          <CashOut />
        </section>
      </main>

      <footer className="foot">
        <span>Bridged with Circle CCTP and settled on Stellar. Testnet and devnet only.</span>
        <nav>
          <a href="/widget-demo.html">Widget demo</a>
          <a href={`/checkout.html?merchant=${DEMO_SHOP}&amount=2&reference=demo&label=Demo%20shop`}>Checkout demo</a>
        </nav>
      </footer>
    </div>
  );
}
