#!/usr/bin/env bash
# Fails on tracked Stellar seeds, Solana keypairs or secrets files.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
found=0
if git grep -nIE '\bS[A-Z2-7]{55}\b' -- ':!pnpm-lock.yaml' >/dev/null; then
  echo "Possible Stellar secret seed in:"; git grep -lIE '\bS[A-Z2-7]{55}\b' -- ':!pnpm-lock.yaml'; found=1
fi
if git grep -nIE '\[([0-9]{1,3}, ?){63}[0-9]{1,3}\]' >/dev/null; then
  echo "Possible Solana keypair array in:"; git grep -lIE '\[([0-9]{1,3}, ?){63}[0-9]{1,3}\]'; found=1
fi
if git ls-files | grep -E '(^|/)\.env$|\.secret$|(^|/)\.keys/' ; then
  echo "A secrets file is tracked."; found=1
fi
[ "$found" = 0 ] && echo "No Stellar seeds, Solana keypairs or secrets files tracked."
exit "$found"
