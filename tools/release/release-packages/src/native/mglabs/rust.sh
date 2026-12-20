#!/usr/bin/env bash
set -eo pipefail
rustup target add "$TARGET"
npm install --prefix .mglabs-tooling --no-audit --no-fund @tauri-apps/cli@2.12.1
