# PinkBunny

Entry for Stellar Hacks: Full Orbit.

Send USDC from Solana, Base, Ethereum or a Stellar wallet, settle through Stellar, receive a bank or mobile-money payout.
Testnet and devnet only.

## Layout

- `packages/core`: CCTP bridge pieces shared by the cash-out site and the checkout widget
  (hook data, Solana burn builder, burn guard, attested-message check, hidden sponsored Stellar account, Iris poller).
- `contracts/escrow`: Soroban escrow for P2P cash-out (lock, mark paid, release with fee, refund after deadline, admin resolve).
  Configuration is set at deploy.
- `apps/web`: the PinkBunny site, the embeddable cash-out widget (`widget.html`), the checkout (`checkout.html`) and their loader (`embed.js`).
- `services/relayer`: fee relayer. Opens sponsored accounts the user signs for, pays for `mint_and_forward`, and covers the fee on the user's USDC payment to a listed payout partner
  after checking the attested message it fetched from Circle. It never holds user funds.
- `services/anchor`: test anchor (SEP-1, SEP-10, SEP-24) for NGN, GHS and TRY withdrawals. Payouts are simulated.
- `services/live-bridge`: live bridge run, Solana devnet USDC to a Stellar testnet account.

## Run

```
pnpm install
packages/core/scripts/fetch-idl.sh   # Circle IDL the tests compare against
pnpm -r test
(cd contracts/escrow && cargo test)
```

## Live run (testnet and devnet)

```
pnpm --filter @cashout/live-bridge keys    # writes throwaway keys to services/live-bridge/.env (git-ignored), prints public keys
pnpm --filter @cashout/live-bridge start
```

Without a `.env`, the run makes throwaway keys in memory and waits for you to fund the printed Solana address
(devnet SOL and devnet USDC). The `live-bridge` workflow on GitHub does the same. See `services/live-bridge/.env.example`.
No key is ever committed, and `scripts/check-secrets.sh` and gitleaks run on every push.

## Widget

Any site can offer PinkBunny cash-out with one script. The widget runs on the PinkBunny origin in an iframe or a popup, so the user's device key, wallet prompts and payout details never pass through the host page.

```html
<script src="https://pinkbunny-psi.vercel.app/embed.js"></script>
<div data-pinkbunny data-amount="5" data-route="ngn-p2p" data-lock></div>
<button data-pinkbunny-open data-amount="5" data-route="ngn-p2p" data-lock>Cash out</button>
```

`data-amount`, `data-route` and `data-chain` preset the form, and `data-lock` fixes the amount and route. Pages that need events call `PinkBunny.mount(element, options)` or `PinkBunny.open(options)` with an `onEvent` callback, which receives `ready`, `stage`, `done` and `error`. Events name the stage only and carry no amount, account or error text. `/widget-demo.html` shows both modes on a sample host page.

Some wallet extensions do not inject into iframes, so the popup is the safer choice for Solana and EVM sources.

## Checkout

The same script takes payments. The payer picks Solana, Base, Ethereum or a Stellar wallet, and the USDC lands in the merchant's Stellar account. A bridged payment is minted straight to the merchant through CCTP, so the payer needs no Stellar account. A Stellar wallet payment carries the reference as its memo.

```html
<button
  data-pinkbunny-checkout-open
  data-merchant="G..."
  data-amount="2"
  data-reference="order-42"
  data-label="My shop"
>
  Pay
</button>
```

`data-pinkbunny-checkout` mounts the same page inline, and `PinkBunny.checkout` and `PinkBunny.openCheckout` take the same options in code. Before any funds move, the page checks that the merchant account exists and holds a testnet USDC trustline. When the payment lands, the host receives a `paid` event with the Stellar transaction hash. The event comes from the payer's browser, so the merchant's server should look the transaction up on Stellar and confirm the recipient, the amount and that the hash has not been used for another order. For Stellar wallet payments, `verifyStellarPayment` in `packages/core` does this check against Horizon, including the reference memo. Bridged payments arrive as Soroban mint calls, which it does not read yet. A bridged payment arrives less Circle's fee, if any, and the page shows the amount the merchant received.

## P2P Cash-out

The P2P route pays out through a liquidity provider (LP) instead of a payout partner. The user locks USDC in the Soroban escrow, the LP pays the bank account and marks the order paid on chain, and the user releases the USDC once the money arrives. The escrow keeps a 0.5 percent fee on release.

1. The site asks the anchor for an order. The anchor returns the escrow address, the LP and a payout reference, which is a SHA-256 hash of the withdrawal id, bank code and account number, so each order on chain is tied to one payout.
2. The USDC arrives through CCTP or from a Stellar wallet, and the user signs `open`. The relayer pays the network fee only after `checkEscrowCall` confirms the contract, the function, the LP and the fee cap.
3. The anchor sees the locked order, pays the bank account through the provider sandbox and calls `mark_paid`. It pays only while at least 10 minutes remain before the deadline.
4. The user confirms the money arrived and signs `release`, and the LP receives the USDC less the fee.

If the LP has not marked the order paid within an hour, anyone can call `refund`, and the USDC goes back to the user. The site calls it when the deadline passes. An order that the LP marked paid and the user never released goes to the admin, who settles it with `resolve`.

The testnet escrow is `CACLYLLXOKZFXQ7SYU6NXJVM7UPLLEKFRD4RMH5UWWKA6KPXWODLTUD4`. The `escrow-deploy` workflow deploys it and extends the contract instance and code for 30 days, so they stay live until about 15 January 2027 unless the workflow extends them again. Each order pays rent for its own storage only, for eight days, which outlasts the longest timeout the contract accepts.

To run the route end to end on testnet, start the `e2e` workflow with `route` set to `p2p`. The `checkout` route pays a merchant from a fresh Stellar wallet and verifies the payment. Naira test payouts are capped at 50 NGN, the smallest transfer the provider sandbox accepts.

## Security

See [SECURITY.md](SECURITY.md) for the checks that run on every push and [docs/threat-model.md](docs/threat-model.md)
for what each control protects.
