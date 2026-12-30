#!/usr/bin/env bash
set -eo pipefail
bun run generate:icons --target desktop
bun run generate:tauri-menu
# The workflow builds packages before running the profile tests.
bun tools/release/release-packages/src/native/mglabs/mcp-bundle.ts
bun run vite build
tar -cf mglabs-frontend.tar dist desktop/icons desktop/generated desktop/binaries/mcp
