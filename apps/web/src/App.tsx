import { APP_NAME, DEMO_SHOP, TAGLINE } from "./brand";
import { BunnyMark } from "./BunnyMark";
import { UpdateSlot } from "./UpdateBar";
import { ConnectWallet } from "./ConnectWallet";
import { CashOut } from "./CashOut";
import { CHAINS } from "./chains";
import { Illustration } from "./Illustration";

const STEPS = [
  "Send USDC on Solana, Base, Ethereum and Stellar. Or XLM on Stellar.",
  "It settles on Stellar in under a minute. We cover the Stellar fees when you send from another chain.",
  "Cash lands in your bank or mobile money account.",
];

// A wallet's in-app browser opens the site with ?from=<chain>, so the form starts on the chain the person chose.
const from = new URLSearchParams(location.search).get("from") ?? undefined;
const startChain = CHAINS.some((c) => c.id === from) ? from : undefined;

function HowItWorks() {
  return (
    <>
      <Illustration />
      <ol className="how">
        {STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </>
  );
}

export default function App() {
  return (
    <div className="page">
      <header className="top">
        <BunnyMark />
        <strong>{APP_NAME}</strong>
        <UpdateSlot />
        <span className="tag">Testnet</span>
        <ConnectWallet />
      </header>
      <UpdateSlot under />

      <main className="grid">
        <section className="hero">
          <h1>{TAGLINE}</h1>
          <p className="wide">
            Pick your bank or mobile money account and approve in your wallet. You don't need a Stellar wallet to start.
          </p>
          <p className="narrow">Approve in your wallet. Cash lands in your bank.</p>
          <HowItWorks />
        </section>

        <section className="card" aria-live="polite">
          <CashOut startChain={startChain} />
        </section>

        {/* On phones the form comes first, so the walkthrough sits under it. */}
        <section className="hero below" aria-label="How it works">
          <h2>How it works</h2>
          <HowItWorks />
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
