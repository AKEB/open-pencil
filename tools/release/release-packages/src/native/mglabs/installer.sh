#!/usr/bin/env bash
set -eo pipefail
tar -xf mglabs-frontend.tar
bash tools/release/release-packages/src/native/mglabs/mcp-compile.sh
sidecar="desktop/binaries/openpencil-mglabs-mcp-$TARGET"
if [[ $TARGET == *windows* ]]; then sidecar+=.exe; fi
node tools/release/release-packages/src/native/mglabs/mcp-smoke.mjs "$sidecar"
cd desktop
node ../.mglabs-tooling/node_modules/@tauri-apps/cli/tauri.js build \
  --target "$TARGET" --features mglabs --bundles "$BUNDLES" \
  --config tauri.mglabs.conf.json --ci
