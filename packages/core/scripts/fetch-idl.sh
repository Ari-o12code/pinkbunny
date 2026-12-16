#!/usr/bin/env sh
# Fetches Circle's V2 IDL for the tests. Not committed.
set -e
dir="$(dirname "$0")/../.cache"
mkdir -p "$dir"
curl -fsSL -o "$dir/token_messenger_minter_v2.json" \
  https://raw.githubusercontent.com/circlefin/solana-cctp-contracts/master/examples/target/idl/token_messenger_minter_v2.json
echo "saved $dir/token_messenger_minter_v2.json"
