#!/usr/bin/env bash
set -eo pipefail
set -euo pipefail
bun mglabs/verify-desktop.mjs tests/fixtures/handoff/offers.fig 3
for platform in linux-x64 linux-arm64 windows-x64 windows-arm64; do
  echo "Checking orders from $platform"
  bun mglabs/verify-desktop.mjs "saved/save-check-$platform/pass-1.fig" 6
  bun mglabs/verify-desktop.mjs "saved/save-check-$platform/pass-2.fig" 12
done
