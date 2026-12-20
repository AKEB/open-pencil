#!/bin/bash
# COMPOSE_CLASSPATH includes Android, Compose UI, foundation and runtime.
set -euo pipefail
work="$(mktemp -d)"
for sample in checkout narrow offers wide; do
  "$KOTLIN_HOME/bin/kotlinc" -cp "$COMPOSE_CLASSPATH" \
    -Xplugin="$KOTLIN_HOME/lib/compose-compiler-plugin.jar" \
    "$1/$sample.kt" -d "$work/$sample.jar"
  test -s "$work/$sample.jar"
  echo "Compose compiled $sample"
done
