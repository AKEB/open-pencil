#!/usr/bin/env bash
set -eo pipefail
bun -e '
  import { NOTICED_ARTIFACTS } from "./tools/release/release-packages/src/notices/artifacts.ts"
  import { writeReleaseNotices } from "./tools/release/release-packages/src/notices/rust.ts"
  const artifacts = NOTICED_ARTIFACTS.map((artifact) => artifact.directory === "desktop"
    ? { ...artifact, targets: [...artifact.targets, "aarch64-unknown-linux-gnu"] }
    : artifact)
  await writeReleaseNotices(process.cwd(), artifacts)
'
