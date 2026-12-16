import { APP_NAME, TAGLINE } from "./brand";
import { BunnyMark } from "./BunnyMark";
import { CashOut } from "./CashOut";
import { Illustration } from "./Illustration";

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
            Send USDC from Solana, Base or Ethereum, or USDC and XLM from a Stellar wallet. Pick your bank or mobile
            money account and confirm once. You don't need a Stellar wallet to start.
          </p>
          <Illustration />
        </section>

        <section className="card" aria-live="polite">
          <CashOut />
        </section>
      </main>
    </div>
  );
}
