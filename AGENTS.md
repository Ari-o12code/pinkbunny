# AGENTS.md

Steps for an agent that builds, runs or checks PinkBunny. Everything runs on Stellar testnet, Solana devnet, Base Sepolia and
Ethereum Sepolia. No step needs a secret from the authors.

## Requirements

- Node.js 22 or later and pnpm 12 (`corepack enable`).
- Rust with `cargo` for the escrow contract tests.
- Network access to `horizon-testnet.stellar.org`, `soroban-testnet.stellar.org` and `friendbot.stellar.org` for the local demo.

## Build and Test

```
pnpm install
packages/core/scripts/fetch-idl.sh
pnpm typecheck
pnpm test
pnpm lint
(cd contracts/escrow && cargo test)
```

All commands must exit with 0.

## Run the Demo

```
pnpm demo
```

The command writes throwaway testnet keys to `services/anchor/.env` and `services/relayer/.env` (git-ignored), funds them from
friendbot, and starts three processes:

| Process | Address               |
| ------- | --------------------- |
| Site    | http://localhost:5173 |
| Anchor  | http://localhost:8787 |
| Relayer | http://localhost:8788 |

Keep it running. In a second shell, check it:

```
pnpm demo:check
```

The check passes when the site serves the PinkBunny page, a fresh key signs in to the anchor with SEP-10, and the relayer builds a
sponsored account transaction. Stop the demo with Ctrl+C.

`pnpm demo --no-start` writes and funds the keys without starting the processes.

## Check the On-Chain Evidence

- The README lists the contract IDs under "Contracts and Accounts" and links each sample transaction to its explorer under
  "Sample Transactions".
- The hosted site is https://www.pinkbunny.app. `GET https://www.pinkbunny.app/version.json` returns the commit it runs.
- The `e2e` workflow under GitHub Actions runs each route against the hosted site with throwaway keys.

## Rules

- Use testnet and devnet only. The demo refuses any other Stellar network.
- Do not commit `.env` files or print secret keys. `scripts/check-secrets.sh` runs on every push.
