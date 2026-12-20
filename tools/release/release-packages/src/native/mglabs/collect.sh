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
  if [[ "$extension" == dmg ]]; then hdiutil verify "$source"; fi
  cp "$source" "installers/OpenPencil-MGLabs_${version}_$PLATFORM.$extension"
done
