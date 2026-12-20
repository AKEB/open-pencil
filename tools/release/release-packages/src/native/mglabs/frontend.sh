#!/usr/bin/env bash
set -eo pipefail
bun run generate:icons --target desktop
bun run generate:tauri-menu
bun run build:packages
bun run vite build
tar -cf mglabs-frontend.tar dist desktop/icons desktop/generated
