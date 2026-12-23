# PinkBunny

Entry for Stellar Hacks: Full Orbit.

Send USDC on Solana, Base, Ethereum or Stellar, settle through Stellar, receive a bank or mobile-money payout.
Testnet and devnet only.

## Who It Is For

- People who hold USDC on Solana, Base, Ethereum or Stellar and want it in a local bank or mobile-money account.
- Apps that pay their users in USDC. The widget adds a cash-out, and the checkout takes payments from any of the four chains.

## What PinkBunny Adds to Stellar

- **One flow from another chain to a bank account.** A user sends USDC from Solana, Base or Ethereum, Circle CCTP V2 mints it on
  Stellar through the forwarder's `mint_and_forward`, and our SEP-24 anchor pays it out to a bank or mobile-money account. Circle
  CCTP went live on Stellar in 2026.
- **No Stellar wallet needed.** Users who come from another chain get a hidden Stellar account that a key in their browser
  controls. The relayer sponsors its reserve and pays the Stellar fees for the mint and the payout payment.
- **Stellar wallets too.** Varial users pay in USDC, or in XLM that a path payment swaps to USDC.
- **A bank payout on testnet.** Naira payouts go out as Paystack test-mode transfers to a bank account.
- **A P2P route on Soroban.** Our escrow contract holds the USDC until a liquidity provider pays the bank, and refunds it after a
  deadline.
- **The site, widget and checkout share one codebase.** The widget is an embeddable cash-out, and all three use the same
  bridge and payout code.
- **Interrupted transfers finish on the next visit.** A mint that waits on Circle completes then, and a late or wrong
  payment to the anchor goes back in USDC.

## What Is Real and What Is Simulated

- Every transfer between chains is a real Circle CCTP transfer on testnet and devnet.
- Naira payouts are real Paystack test-mode transfers.
- Cedi, lira and US dollar payouts are simulated by our own anchor. No money leaves it.
- The P2P route uses a real escrow contract on Stellar testnet. Our own anchor acts as the liquidity provider and pays through the Paystack test sandbox.

## Repository Layout

- `packages/core`: CCTP bridge pieces shared by the cash-out site and the checkout widget
  (hook data, Solana burn builder, burn guard, attested-message check, hidden sponsored Stellar account, Iris poller).
- `contracts/escrow`: Soroban escrow for P2P cash-out (lock, mark paid, release with fee, refund after deadline, admin resolve).
  Configuration is set at deploy.
- `apps/web`: the PinkBunny site, the embeddable cash-out widget (`widget.html`), the checkout (`checkout.html`) and their loader (`embed.js`).
- `services/relayer`: fee relayer. Opens sponsored accounts the user signs for, pays for `mint_and_forward`, and covers the fee on the user's USDC payment to a listed payout partner
  after checking the attested message it fetched from Circle. It never holds user funds.
- `services/anchor`: test anchor (SEP-1, SEP-10, SEP-24) for NGN, GHS, TRY and USD withdrawals. NGN payouts go through Paystack test mode. GHS, TRY and USD payouts are simulated.
- `services/live-bridge`: live runs against testnet. CCTP bridge runs from Solana devnet, Base Sepolia and Ethereum Sepolia to a Stellar testnet account, plus end-to-end cash-out, P2P, checkout and anchor checks.

## Live Demo

- Site: https://www.pinkbunny.app
- Widget demo on a sample shop page: https://www.pinkbunny.app/widget-demo.html
- Checkout: https://www.pinkbunny.app/checkout.html

Everything runs on Stellar testnet, Solana devnet, Base Sepolia and Ethereum Sepolia. Naira payouts go through Paystack test mode, and GHS, TRY and USD payouts are simulated.

### Try It in 3 Minutes

1. In Phantom, turn on testnet mode and pick Solana devnet.
2. Get devnet SOL for fees from [Solana's faucet](https://faucet.solana.com/) and test USDC from
   [Circle's faucet](https://faucet.circle.com/) (Solana Devnet). Circle's faucet gives 20 USDC per address on each chain every
   2 hours, on Stellar testnet, Base Sepolia and Ethereum Sepolia as well.
3. On https://www.pinkbunny.app, pick Solana, enter 0.1, keep Nigerian bank, select **Use 1000000001 at Zenith Bank** and connect
   your wallet.
4. Approve in Phantom. The progress card shows each step, and the result links every transaction on its explorer.

If a wallet holds too little USDC, the page says so and links to Circle's faucet. To see the flows without a wallet, open the
`e2e` workflow runs under Actions, which run each route on testnet with throwaway keys.

### Contracts and Accounts (Stellar testnet)

| What                                     | ID                                                         |
| ---------------------------------------- | ---------------------------------------------------------- |
| P2P escrow (ours)                        | `CACLYLLXOKZFXQ7SYU6NXJVM7UPLLEKFRD4RMH5UWWKA6KPXWODLTUD4` |
| Circle CCTP forwarder                    | `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` |
| Circle TokenMessengerMinter              | `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP` |
| USDC asset contract                      | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| USDC issuer                              | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` |
| Anchor distribution account and treasury | `GD7SNYA5ILTP3GGGQ5JPBGHZBEVMRYQ5IB7O7LGYZCSO7AK7AYHYPVD6` |
| Demo shop, signed for by the treasury    | `GDLZVWGAMXWYMJVFT3EGGYZN7M6WOL5GGTENEX64DUKY4GRAVQDA6QYO` |
| Fee sponsor                              | `GA7ILIVDTRHXFV73HBIW4TXN74FSAHNBJNUHHFL2EKVBMR7YLZ3XY42G` |

### Sample Transactions

| Flow                                                                                                         | Network          | Hash                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Solana burn to Stellar                                                                                       | Solana devnet    | [`oNSBMKTd9e1Axh4y1P8vhgxa7TxtreaJKJwzXuc26TB7wvhromJtbhxUvatLMLDpq514gVZHKnTmr7Aq2KTYb6g`](https://explorer.solana.com/tx/oNSBMKTd9e1Axh4y1P8vhgxa7TxtreaJKJwzXuc26TB7wvhromJtbhxUvatLMLDpq514gVZHKnTmr7Aq2KTYb6g?cluster=devnet)   |
| Its `mint_and_forward` on Stellar                                                                            | Stellar testnet  | [`d83c81478c8d12cedd47fa3075fd27bb6803ff5704cac0b6c56fcc81f58c6f51`](https://stellar.expert/explorer/testnet/tx/d83c81478c8d12cedd47fa3075fd27bb6803ff5704cac0b6c56fcc81f58c6f51)                                                    |
| Base Sepolia burn to Stellar                                                                                 | Base Sepolia     | [`0x7f6f79850be6545f49dc7ab5d323dac43bfa32e32f39967270b1b7682f0d54fe`](https://sepolia.basescan.org/tx/0x7f6f79850be6545f49dc7ab5d323dac43bfa32e32f39967270b1b7682f0d54fe)                                                           |
| Its `mint_and_forward` on Stellar, 1 USDC to a user with 0 XLM                                               | Stellar testnet  | [`3c0ddd6cca775c939343cc211910eabdf7e2ae3f6373c026efdab1f50d8bdc73`](https://stellar.expert/explorer/testnet/tx/3c0ddd6cca775c939343cc211910eabdf7e2ae3f6373c026efdab1f50d8bdc73)                                                    |
| Ethereum Sepolia burn to Stellar                                                                             | Ethereum Sepolia | [`0xaf91e3eb9ebf14c238c6e5b02eadaca7fb0d3c2e7989175b76301d4484bbb508`](https://sepolia.etherscan.io/tx/0xaf91e3eb9ebf14c238c6e5b02eadaca7fb0d3c2e7989175b76301d4484bbb508)                                                           |
| Its `mint_and_forward` on Stellar                                                                            | Stellar testnet  | [`4b96c97ff005c4717e0d758993700e8a81964b08f705982f6e0c86b1645c727f`](https://stellar.expert/explorer/testnet/tx/4b96c97ff005c4717e0d758993700e8a81964b08f705982f6e0c86b1645c727f)                                                    |
| Base Sepolia fast transfer: attested in 15 s, on Stellar 22 s after the burn, Circle fee 0.00013 USDC        | Base Sepolia     | [`0x103231a8bdbef61c3d2c1f85498f8b3137c2c3bdfce1e2f9eb9bd6c502037a91`](https://sepolia.basescan.org/tx/0x103231a8bdbef61c3d2c1f85498f8b3137c2c3bdfce1e2f9eb9bd6c502037a91)                                                           |
| Its `mint_and_forward` on Stellar                                                                            | Stellar testnet  | [`f849933d8c933395112180ab3e4343eb4910015aa6b0d6e6d1a8e40339169c37`](https://stellar.expert/explorer/testnet/tx/f849933d8c933395112180ab3e4343eb4910015aa6b0d6e6d1a8e40339169c37)                                                    |
| Ethereum Sepolia fast transfer: attested in 46 s, on Stellar 48 s after the burn, Circle fee 0.0001 USDC     | Ethereum Sepolia | [`0x03aee98f02ea1193e1809ad8a71563bf46d81de9a48fc0bcfe378f0d16995a1b`](https://sepolia.etherscan.io/tx/0x03aee98f02ea1193e1809ad8a71563bf46d81de9a48fc0bcfe378f0d16995a1b)                                                           |
| Its `mint_and_forward` on Stellar                                                                            | Stellar testnet  | [`1407c770b497021bf4535004749ec8d00be9960e5f7791b1bb7eec049eb8727a`](https://stellar.expert/explorer/testnet/tx/1407c770b497021bf4535004749ec8d00be9960e5f7791b1bb7eec049eb8727a)                                                    |
| Solana fast transfer: attested in 5 s, on Stellar 13 s after the burn, Circle fee 0.0001 USDC                | Solana devnet    | [`2KKBsef7zxZp7bNnDSHdnUKMaVmiV4hFCGsZmb3j4ihciTknmtqNWQzoCRpWEob82Qqd5LoHWGAGPgs7gCbREcvJ`](https://explorer.solana.com/tx/2KKBsef7zxZp7bNnDSHdnUKMaVmiV4hFCGsZmb3j4ihciTknmtqNWQzoCRpWEob82Qqd5LoHWGAGPgs7gCbREcvJ?cluster=devnet) |
| Its `mint_and_forward` on Stellar                                                                            | Stellar testnet  | [`7f3ba7f2c040d0ec9533d6c8d27649e993e61aab4e4d6a93ab06b783bf15d337`](https://stellar.expert/explorer/testnet/tx/7f3ba7f2c040d0ec9533d6c8d27649e993e61aab4e4d6a93ab06b783bf15d337)                                                    |
| Bank payout: sponsored USDC payment to the anchor, paid out through Paystack test mode                       | Stellar testnet  | [`103ca2b23b1fbf0d8ef76def344985fb778f8ea7dad0a4786e0491d3db7c81e9`](https://stellar.expert/explorer/testnet/tx/103ca2b23b1fbf0d8ef76def344985fb778f8ea7dad0a4786e0491d3db7c81e9)                                                    |
| GHS cash-out: 2 USDC paid to the anchor, 23.56 GHS out on the simulated rail                                 | Stellar testnet  | [`49468948d0f9edf5c9f1629ec06e60526504aa4ecf3fff46d6d1a3720d301bcc`](https://stellar.expert/explorer/testnet/tx/49468948d0f9edf5c9f1629ec06e60526504aa4ecf3fff46d6d1a3720d301bcc)                                                    |
| TRY cash-out: 2 USDC paid to the anchor, 102.03 TRY out on the simulated rail                                | Stellar testnet  | [`6fa89c83128677790212fa466fa74a905d5c086ad159ee9159642d0f4d1510eb`](https://stellar.expert/explorer/testnet/tx/6fa89c83128677790212fa466fa74a905d5c086ad159ee9159642d0f4d1510eb)                                                    |
| P2P: LP marks an escrow order paid                                                                           | Stellar testnet  | [`383b8e3962e4fd263b6993fd767a91522c66843ea16b1fe524f371aa6f89db7d`](https://stellar.expert/explorer/testnet/tx/383b8e3962e4fd263b6993fd767a91522c66843ea16b1fe524f371aa6f89db7d)                                                    |
| P2P: user releases the escrow, fee sponsored                                                                 | Stellar testnet  | [`369ae16cb93a321c07f54ff6b2e126f605c9758fd5df98ad7c64a5e697f936e5`](https://stellar.expert/explorer/testnet/tx/369ae16cb93a321c07f54ff6b2e126f605c9758fd5df98ad7c64a5e697f936e5)                                                    |
| Checkout paid from a Stellar wallet, with the order reference as memo                                        | Stellar testnet  | [`8bf6853a8d275522ee7aa96a79681f8986d1dde228e861a8ee7aac4091abceaf`](https://stellar.expert/explorer/testnet/tx/8bf6853a8d275522ee7aa96a79681f8986d1dde228e861a8ee7aac4091abceaf)                                                    |
| Checkout paid from Phantom on Solana devnet, minted to the treasury before the demo shop had its own account | Stellar testnet  | [`7bed33939194573b4b2b577a9060f1d58c4c51a5cd858d7517484a1b28322e27`](https://stellar.expert/explorer/testnet/tx/7bed33939194573b4b2b577a9060f1d58c4c51a5cd858d7517484a1b28322e27)                                                    |

Burns use CCTP Fast Transfer when Circle offers it for the route and the amount fits its allowance, and the Standard path otherwise. Circle's fast fee is read from its fee API before each burn and added to the quote. The first three bridge runs above used the Standard path, which took about 20 seconds from Solana. From Base and Ethereum, Circle's Standard path waits for finality, which takes about 20 minutes. The site quotes those times only when it falls back to Standard.

Each hash links to its explorer.

## How to Run

You need Node.js 22 or later, pnpm 12 (`corepack enable`) and Rust for the escrow contract tests. Agents can follow
[AGENTS.md](AGENTS.md).

```
pnpm install
packages/core/scripts/fetch-idl.sh   # Circle IDL the tests compare against
pnpm test
(cd contracts/escrow && cargo test)
```

### Run the Stack Locally

One command makes throwaway testnet keys, funds them from friendbot and starts the anchor, the relayer and the site:

```
pnpm demo         # site on http://localhost:5173, anchor on :8787, relayer on :8788
pnpm demo:check   # in a second terminal: checks the site, a SEP-10 sign-in and the relayer
```

The keys go to the git-ignored `services/anchor/.env` and `services/relayer/.env`, and only public keys are printed. The command
runs on Stellar testnet only. `pnpm demo --no-start` writes and funds the keys without starting anything.

To set the services up by hand instead, copy each `.env.example` to `.env` and fill in the variables below. A missing or wrong
key stops the service with a one-line message that names it.

```
cp services/anchor/.env.example services/anchor/.env
cp services/relayer/.env.example services/relayer/.env
pnpm --filter @cashout/anchor start      # http://localhost:8787
pnpm --filter @cashout/relayer start     # http://localhost:8788
pnpm --filter @cashout/web dev           # http://localhost:5173
```

| Variable                                        | Service | Purpose                                                                       |
| ----------------------------------------------- | ------- | ----------------------------------------------------------------------------- |
| `ANCHOR_HOME_DOMAIN`, `ANCHOR_BASE_URL`         | anchor  | Where the anchor serves `stellar.toml`, SEP-10 and SEP-24                     |
| `ANCHOR_SIGNING_SECRET`                         | anchor  | SEP-10 signing key, a fresh testnet key                                       |
| `ANCHOR_JWT_SECRET`                             | anchor  | Random string, 32 bytes or more                                               |
| `ANCHOR_DISTRIBUTION_ACCOUNT`                   | anchor  | Account that receives withdrawals                                             |
| `PAYSTACK_SECRET_KEY`                           | anchor  | Optional. A Paystack test key (`sk_test_`). Without it, payouts are simulated |
| `ESCROW_CONTRACT`, `ESCROW_LPS`, `ESCROW_ADMIN` | anchor  | Optional. Turn on the P2P route                                               |
| `RELAYER_SPONSOR_SECRET`                        | relayer | Testnet key that pays fees. Fund it from friendbot                            |
| `RELAYER_PAYEES`                                | relayer | Comma-separated accounts users may pay with a sponsored fee                   |
| `RELAYER_ALLOWED_ORIGINS`                       | relayer | Site origins allowed to call the relayer                                      |
| `VITE_ANCHOR_DOMAIN`, `VITE_RELAYER_URL`        | web     | Where the site finds the anchor and the relayer                               |

The hosted build on Vercel derives every key from one `PINKBUNNY_SECRET` (see `services/vercel/src/config.ts`) and keeps anchor state in Postgres through `DATABASE_URL`. It serves the anchor and relayer on www.pinkbunny.app, and `PINKBUNNY_DOMAIN` sets another domain.

### Run the Live Tests

The GitHub Actions workflows run each flow against testnet with throwaway keys, so they need no secrets.

| Workflow                    | What it proves                                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `live-bridge`               | Burns devnet USDC on Solana and mints it to a hidden Stellar account through CCTP                                                               |
| `live-bridge-evm`           | The same bridge from Base Sepolia and Ethereum Sepolia                                                                                          |
| `e2e` with `route=sep24`    | Cash-out through the hosted anchor. `currency=NGN` pays a Paystack test bank account, and `GHS`, `TRY` and `USD` complete on the simulated rail |
| `e2e` with `route=stellar`  | Cash-out paid straight from the user's own funded Stellar wallet, signed the way Varial signs, with no sponsored account                        |
| `e2e` with `route=p2p`      | Cash-out through the Soroban escrow and an LP                                                                                                   |
| `e2e` with `route=checkout` | Shop payment from a Stellar wallet, and the shop's check of the bridged payment above                                                           |
| `anchor-check`              | Our anchor and the public test anchors pass SEP-10 and start a withdrawal                                                                       |
| `usd-anchor`                | Probes a US dollar withdrawal on testanchor.stellar.org through SEP-12 and SEP-6                                                                |

To run the bridge from your own machine:

```
pnpm --filter @cashout/live-bridge keys    # writes throwaway keys to services/live-bridge/.env (git-ignored), prints public keys
pnpm --filter @cashout/live-bridge start
```

Without a `.env`, the run makes throwaway keys in memory and waits for you to fund the printed Solana address
(devnet SOL and devnet USDC). No key is ever committed, and `scripts/check-secrets.sh` and gitleaks run on every push.

## Widget

Any site can offer PinkBunny cash-out with one script. The widget runs on the PinkBunny origin in an iframe or a popup, so the user's device key, wallet prompts and payout details never pass through the host page.

```html
<script src="https://www.pinkbunny.app/embed.js"></script>
<div data-pinkbunny data-amount="0.1" data-route="ngn-p2p" data-lock></div>
<button data-pinkbunny-open data-amount="0.1" data-route="ngn-p2p" data-lock>Cash out</button>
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

`data-pinkbunny-checkout` mounts the same page inline, and `PinkBunny.checkout` and `PinkBunny.openCheckout` take the same options in code. Before any funds move, the page checks that the merchant account exists and holds a testnet USDC trustline. When the payment lands, the host receives a `paid` event with the Stellar transaction hash. The event comes from the payer's browser, so the merchant's server should look the transaction up on Stellar and confirm the recipient, the amount and that the hash has not been used for another order. `verifyStellarPayment` in `packages/core` does this check against Horizon. For a Stellar wallet payment it also checks the reference memo. A bridged payment arrives as a Soroban `mint_and_forward` call with no memo, so the check reads the USDC that the CCTP forwarder passed on to the merchant in that call, and the merchant ties the hash to the order. A bridged payment arrives less Circle's fee, if any, and the page shows the amount the merchant received.

## Bank Payouts

The anchor sends each payout through a payout rail. A rail lists the banks for a currency, sends the payout and returns the provider's reference, reports a low balance and says whether the currency uses a provider sandbox. To add another provider, write a rail for its API and select it in `railFromEnv`. The withdrawal flow, the P2P route and the widget do not change.

The Paystack rail runs only with a test key (`sk_test_` or `rk_test_`). It sends NGN to the chosen bank with the reference `pinkbunny-<withdrawal id>`. GHS, TRY and USD use the simulated rail. Naira test payouts are limited to 0.1 USDC and capped at 140 NGN.

Payouts use fixed reference rates from December 2026 (CBN official NGN, Bank of Ghana interbank GHS, market TRY), set in `packages/core/src/testRates.ts`. The site's quote, the anchor's `amount_out` and the payout all come from the same function there, after the 0.5 percent fee.

US dollar payouts go through the same anchor at a 1:1 reference rate. They first went to testanchor.stellar.org, the Stellar Development Foundation's reference anchor, but its SEP-24 withdrawal opens its own KYC form, and on Dec 17, 2026 its SEP-6 withdrawal stayed `incomplete` with no payment address. The `usd-anchor` run still probes that anchor. The form stops taking NGN cash-outs when the test balance is low.

Paystack transfer approvals are on for the test integration. Paystack posts each transfer to `/anchor/paystack/approve` before it sends the money. The anchor approves a transfer only if it is a naira payout that the anchor is sending, or sent less than 10 minutes ago, with the same reference and amount. All other transfers are rejected, so a transfer made with a leaked key does not go through. The endpoint logs approvals and the field names of rejected requests, never their values.

## P2P Cash-out

The P2P route pays out through a liquidity provider (LP) instead of a payout partner. The user locks USDC in the Soroban escrow, the LP pays the bank account and marks the order paid on chain, and the user releases the USDC once the money arrives. The escrow keeps a 0.5 percent fee on release. The fee is fixed when the order opens, rounds up so split orders cannot avoid it, and goes to the treasury. The contract rejects a fee above 5 percent.

1. The site asks the anchor for an order. The anchor returns the escrow address, the LP and a payout reference, which is a SHA-256 hash of the withdrawal id, bank code and account number, so each order on chain is tied to one payout.
2. The USDC arrives through CCTP or from a Stellar wallet, and the user signs `open`. The relayer pays the network fee only after `checkEscrowCall` confirms the contract, the function, the LP and the fee cap.
3. The anchor sees the locked order, pays the bank account through the provider sandbox and calls `mark_paid`. It pays only while at least 10 minutes remain before the deadline.
4. The user confirms the money arrived and signs `release`, and the LP receives the USDC less the fee.

If the LP has not marked the order paid within an hour, anyone can call `refund`, and the USDC goes back to the user. The site calls it when the deadline passes. An order that the LP marked paid and the user never released goes to the admin, who settles it with `resolve`.

The testnet escrow is `CACLYLLXOKZFXQ7SYU6NXJVM7UPLLEKFRD4RMH5UWWKA6KPXWODLTUD4`. The `escrow-deploy` workflow deploys it and extends the contract instance and code for 30 days, so they stay live until about 15 January 2027 unless the workflow extends them again. Each order pays rent for its own storage only, for eight days, which outlasts the longest timeout the contract accepts.

To run the route end to end on testnet, start the `e2e` workflow with `route` set to `p2p`. The `checkout` route pays a merchant from a fresh Stellar wallet and verifies the payment. Naira test payouts are capped at 140 NGN, which covers the 0.1 USDC naira limit. The default `sep24` route also sends the approval endpoint a changed amount and an unknown reference, and fails if either is approved.

## Security

See [SECURITY.md](SECURITY.md) for the checks that run on every push and [docs/threat-model.md](docs/threat-model.md)
for what each control protects.

## License

Copyright 2026 Al-Ameen Quadri

PinkBunny is licensed under the [Apache License, Version 2.0](LICENSE). You may not use this project except in
compliance with the License. Unless required by applicable law or agreed to in writing, software distributed under the
License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and limitations under the License.
