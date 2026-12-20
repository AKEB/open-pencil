#!/bin/bash
# Run from the repository root on an isolated 1080 x 2340 Android emulator.
set -euo pipefail
: "${ANDROID_SERIAL:?Set ANDROID_SERIAL to a disposable emulator}"
[[ "$ANDROID_SERIAL" =~ ^emulator-[0-9]+$ ]]
work="$(mktemp -d)"
here=mglabs/acceptance/android
mkdir -p "$work/src/main/java"
cp "$here"/{build.gradle,settings.gradle,gradle.properties} "$work/"
cp "$here"/AndroidManifest.xml "$work/src/main/"
cp "$here"/{Demo,Phone}.kt "$work/src/main/java/"
bun mglabs/acceptance/native.ts "$work/layers"
for file in checkout narrow offers wide; do
  { echo "package studio.$file";cat "$work/layers/$file.kt"; } >"$work/src/main/java/$file.kt"
done
"${GRADLE:-gradle}" --offline --no-daemon --max-workers=3 -p "$work" assembleDebug
adb install -r "$work/build/outputs/apk/debug/StudioDemo-debug.apk"
adb shell am start -W -n studio.pilot/.Demo
sleep 2
adb exec-out screencap -p >"$work/android.png"
bun "$here/verify.mjs" "$work/android.png"
