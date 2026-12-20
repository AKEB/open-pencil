#!/usr/bin/env bash
set -eo pipefail
tar -xf mglabs-frontend.tar
cd desktop
node ../.mglabs-tooling/node_modules/@tauri-apps/cli/tauri.js build \
  --target "$TARGET" --features mglabs --bundles "$BUNDLES" \
  --config tauri.mglabs.conf.json --ci
