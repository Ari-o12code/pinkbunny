# Security

PinkBunny runs on Stellar testnet, Solana devnet, Base Sepolia and Ethereum Sepolia only. No real money moves, and bank and mobile-money payouts are simulated by a test anchor. The controls below are built so the same code can be audited before any mainnet use, which it has not had yet.

## Reporting a Problem

Use Report a vulnerability under this repository's Security tab, which opens a private advisory, and please do not open a public issue for a vulnerability. Include the commit, the steps to reproduce and what you expected to happen.

## What Is Checked on Every Push

| Check                                                            | Workflow      | What it catches                                                            |
| ---------------------------------------------------------------- | ------------- | -------------------------------------------------------------------------- |
| Unit, property and invariant tests                               | `test`        | Escrow state machine, CCTP message checks, sponsor policy, form validation |
| `cargo clippy -D warnings`, `cargo fmt --check`                  | `test`        | Rust lint and format                                                       |
| oxlint, prettier, `tsc`                                          | `test`        | TypeScript lint, format and types                                          |
| `scripts/check-secrets.sh` and gitleaks over the full history    | `secret-scan` | Stellar seeds, Solana keypairs, `.env` files, generic keys                 |
| `pnpm audit --prod --audit-level high`                           | `security`    | Known high and critical npm advisories                                     |
| `cargo audit`                                                    | `security`    | Known RustSec advisories in the contract's dependencies                    |
| Semgrep (TypeScript, React, Rust, GitHub Actions, secrets rules) | `security`    | Common injection, unsafe pattern and workflow mistakes                     |
| Dependabot                                                       | weekly        | Outdated actions, npm packages and crates                                  |

Every workflow runs with a read-only `GITHUB_TOKEN`. The `live-bridge` workflow also has `statuses: write`, which it uses to post the address it is waiting on as a commit status. Every action is pinned to a full commit SHA.

## Keys and Secrets

No key is committed. Live runs create throwaway testnet keys in memory, or read them from a git-ignored `services/live-bridge/.env`. Logs print public keys and transaction hashes only, never seeds, SEP-10 tokens, attestations or interactive URLs. Hosted services will read their keys from the host's secret store.

## Known and Accepted Advisories

| Advisory                                 | Where                         | Why it is accepted                                                                                                                  |
| ---------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| stream-json below 3.6.0 (3 moderate)     | `@solana/web3.js` to `jayson` | web3.js loads `jayson/lib/client/browser`, which never imports stream-json. stream-json 3 breaks jayson, so it cannot be overridden |
| RUSTSEC-2026-0387 (crypto-bigint)        | `soroban-env-host`, test only | Not in the contract's wasm. Pinned by soroban-sdk 30                                                                                |
| RUSTSEC-2026-0620 (curve25519-dalek 4.1) | `soroban-env-host`, test only | Not in the contract's wasm. Pinned by soroban-sdk 30                                                                                |

uuid is overridden to 11.1.1 or later for `jayson`, which clears the uuid advisory.

The threat model is in [docs/threat-model.md](docs/threat-model.md).
