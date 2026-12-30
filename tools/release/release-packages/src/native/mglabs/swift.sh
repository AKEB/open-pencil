#!/usr/bin/env bash
set -eo pipefail
mkdir -p "$RUNNER_TEMP/swift-target"
cat >"$RUNNER_TEMP/swift-target/swift" <<'SCRIPT'
#!/bin/bash
set -eu
if [[ "$1" != build ]]; then exec /usr/bin/swift "$@"; fi
case "$PWD" in
  */swift/sf-symbols) library=libSFSymbols.a ;;
  */swift/pasteboard) library=libPasteboard.a ;;
  *) exec /usr/bin/swift "$@" ;;
esac
args=()
out=''
while [[ $# -gt 0 ]]; do
  case "$1" in
    --arch) args+=(--arch arm64); shift 2 ;;
    --build-path) out=$2; args+=("$1" "$2"); shift 2 ;;
    *) args+=("$1"); shift ;;
  esac
done
/usr/bin/swift "${args[@]}"
# SwiftPM output paths vary between Xcode releases. Give rustc a stable
# search path instead of relying on swift-rs guessing the host triple.
archive=$(find "$out" -type f -path "*/arm64-*/release/$library" -print -quit)
if [[ -z "$archive" ]]; then archive=$(find "$out" -type f -name "$library" -print -quit); fi
test -n "$archive"
lipo "$archive" -verify_arch arm64
cp "$archive" "$RUNNER_TEMP/swift-target/$library"
SCRIPT
chmod +x "$RUNNER_TEMP/swift-target/swift"
echo "$RUNNER_TEMP/swift-target" >> "$GITHUB_PATH"
echo "CARGO_TARGET_AARCH64_APPLE_DARWIN_RUSTFLAGS=-Lnative=$RUNNER_TEMP/swift-target" >> "$GITHUB_ENV"
