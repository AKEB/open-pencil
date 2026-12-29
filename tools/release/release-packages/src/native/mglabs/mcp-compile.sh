#!/usr/bin/env bash
set -euo pipefail
# Compile on the runner for the target architecture, with the pinned Bun runtime.
case "$(bun -p 'process.arch + "-" + process.platform'):$TARGET" in
  arm64-darwin:aarch64-apple-darwin|x64-darwin:x86_64-apple-darwin|\
  arm64-linux:aarch64-unknown-linux-gnu|x64-linux:x86_64-unknown-linux-gnu|\
  arm64-win32:aarch64-pc-windows-msvc|x64-win32:x86_64-pc-windows-msvc) ;;
  *) echo "MCP requires a native runner for $TARGET" >&2; exit 1 ;;
esac
out="../openpencil-mglabs-mcp-$TARGET"
flags=()
if [[ $TARGET == *windows* ]]; then
  out+=.exe
  flags+=(--windows-hide-console)
fi
cd desktop/binaries/mcp
bun build --compile --no-compile-autoload-dotenv --no-compile-autoload-bunfig \
  --asset=taffy.wasm --asset=canvaskit.wasm --asset=harfbuzz.wasm \
  "${flags[@]}" server.mjs --outfile "$out"
wc -c "$out"
