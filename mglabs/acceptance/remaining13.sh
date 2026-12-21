#!/usr/bin/env bash
# Run from the workspace root on macOS. See mglabs/PILOT-75-126.md.
set -euo pipefail
export MGLABS_APACHE_DRILL=1
bun test --timeout 90000 mglabs/{catalog,site,xd,interchange}.test.mjs
bun test --timeout 90000 packages/cloud/tests/integration/server/auth/organization.test.ts
bun test --timeout 90000 tests/app/editor/handoff/{pilot,github-library,inpaint}.test.ts
bun mglabs/acceptance/landing.mjs
export VITE_MGLABS_INPAINT_ORIGIN=http://127.0.0.1:17865
export VITE_MGLABS_AI_LOCAL_ONLY=on VITE_MGLABS_AI_ALLOW_MEDIA=on
export VITE_MGLABS_TEAM_FONTS=on VITE_MGLABS_PROTOTYPE_EDIT=on
export OPENPENCIL_TEST_SERVER=app OPENPENCIL_TEST_MCP_PORT=17699 OPENPENCIL_TEST_PORT=17801
node_modules/.bin/playwright test --workers=2 --project=openpencil --project=openpencil-webkit \
  --timeout 95000 tests/e2e/editor/{input,inpaint.webkit,deck-demo.webkit,sources.webkit,aurora.webkit}.spec.ts \
  -g 'a generated shader|two GitHub organizations|F131|F147|B146|B96a|B121c' --retries=0
