#!/usr/bin/env bash
set -eo pipefail
sudo apt-get install -y xvfb xauth xdotool
cp tests/fixtures/handoff/offers.fig "$RUNNER_TEMP/offers.fig"
xvfb-run -a bash -eu <<'SCRIPT'
for pass in 1 2; do
  doc="$RUNNER_TEMP/offers.fig"
  before=$(stat -c %y "$doc")
  "target/$TARGET/release/OpenPencilMGLabs" "$doc" &
  pid=$!
  window=$(timeout 40 xdotool search --sync --onlyvisible --pid "$pid" | head -1)
  xdotool windowfocus "$window"
  xdotool getwindowname "$window"
  sleep 20
  node tools/release/release-packages/src/native/mglabs/mcp-connected.mjs "target/$TARGET/release/openpencil-mglabs-mcp"
  xdotool key --delay 150 ctrl+a ctrl+d
  sleep 1
  xdotool key ctrl+s
  sleep 6
  kill -TERM "$pid"
  wait "$pid" || true
  test "$(stat -c %y "$doc")" != "$before"
  unzip -tq "$doc"
  cp "$doc" "$RUNNER_TEMP/pass-$pass.fig"
  echo "Verified pass $pass"
done
SCRIPT
