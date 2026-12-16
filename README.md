# PinkBunny

Entry for Stellar Hacks: Full Orbit.

Send USDC from Solana, Base, Ethereum or a Stellar wallet, settle through Stellar, receive a bank or mobile-money payout.
Testnet and devnet only.

## Layout

- `packages/core`: CCTP bridge pieces shared by the cash-out site and the checkout widget
  (hook data, Solana burn builder, burn guard, attested-message check, hidden sponsored Stellar account, Iris poller).
- `contracts/escrow`: Soroban escrow for P2P cash-out (lock, mark paid, release with fee, refund after deadline, admin resolve).
  Configuration is set at deploy.
- `apps/web`: the PinkBunny site.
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
No key is ever committed; `scripts/check-secrets.sh` and gitleaks run on every push.

## Security

See [SECURITY.md](SECURITY.md) for the checks that run on every push and [docs/threat-model.md](docs/threat-model.md)
for what each control protects.
