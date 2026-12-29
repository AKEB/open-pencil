#!/usr/bin/env bash
set -eo pipefail
target_dir="target/$TARGET/release"
executable="$target_dir/OpenPencilMGLabs"
if [[ "$RUNNER_OS" == Windows ]]; then executable="$executable.exe"; fi
description=$(file -b "$executable")
echo "$description"
if [[ "$EXPECTED_ARCH" == arm64 ]]; then
  grep -Eiq 'arm64|aarch64|ARM aarch64' <<< "$description"
else
  grep -Eiq 'x86[_-]64|amd64' <<< "$description"
fi
sidecar="$target_dir/openpencil-mglabs-mcp"
case "$RUNNER_OS" in
  Windows) sidecar+=.exe ;;
  macOS) sidecar="$target_dir/bundle/macos/OpenPencil MGLabs.app/Contents/MacOS/openpencil-mglabs-mcp" ;;
esac
node tools/release/release-packages/src/native/mglabs/mcp-smoke.mjs "$sidecar"
version=$(node -p 'require("./package.json").version')
mkdir -p installers
case "$RUNNER_OS" in
  Windows) extensions=(exe) ;;
  Linux) extensions=(deb rpm) ;;
  macOS) extensions=(dmg) ;;
esac
for extension in "${extensions[@]}"; do
  bundles=()
  while IFS= read -r -d '' source; do
    bundles+=("$source")
  done < <(find "$target_dir/bundle" -type f -name "*.$extension" -print0)
  if [[ ${#bundles[@]} -ne 1 ]]; then
    echo "Expected one .$extension bundle for $TARGET" >&2
    exit 1
  fi
  source="${bundles[0]}"
  if [[ "$extension" == deb ]]; then
    # Debian archives use relative paths. Verify the installed file itself.
    extracted=$(mktemp -d "$RUNNER_TEMP/mglabs-deb.XXXXXX")
    dpkg-deb -x "$source" "$extracted"
    test -x "$extracted/usr/bin/openpencil-mglabs-mcp"
    cmp "$sidecar" "$extracted/usr/bin/openpencil-mglabs-mcp"
    node tools/release/release-packages/src/native/mglabs/mcp-smoke.mjs "$extracted/usr/bin/openpencil-mglabs-mcp"
  elif [[ "$extension" == rpm ]]; then
    rpm -qlp "$source" | grep -Ex '(\./|/)?usr/bin/openpencil-mglabs-mcp'
  fi
  if [[ "$extension" == dmg ]]; then hdiutil verify "$source"; fi
  echo "$PLATFORM $extension: $(wc -c < "$source") bytes" >> "$GITHUB_STEP_SUMMARY"
  cp "$source" "installers/OpenPencil-MGLabs_${version}_$PLATFORM.$extension"
done
