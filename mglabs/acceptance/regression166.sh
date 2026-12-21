#!/usr/bin/env bash
# Run from the checkout root. Each group fails on the first unexpected result.
set -euo pipefail
export MGLABS_APACHE_DRILL=1
cloud=packages/cloud/tests
tests() { bun test --timeout 90000 "$@"; }
editor() (
  export VITE_MGLABS_PROTOTYPE_EDIT=on OPENPENCIL_DEV_MCP_PORT=17771 SOAK_PORT=27921 SOAK_IPV4=1
  if [[ ! -f scratch/load79/20000-1000.fig ]]; then bun mglabs/workloads.mjs; fi
  node mglabs/acceptance/editor-server.mjs &
  pid=$!
  trap 'kill -TERM "$pid" 2>/dev/null || true' EXIT
  for i in {1..60}; do
    if curl -fsS "http://127.0.0.1:$SOAK_PORT/" >/dev/null 2>&1; then break; fi
    kill -0 "$pid"
    sleep 1
  done
  kill -0 "$pid"
  curl -fsS "http://127.0.0.1:$SOAK_PORT/" >/dev/null
  bun "$cloud/e2e/checkout.mjs"
  node mglabs/soak.mjs "${SOAK_SECONDS:-155}"
)
browser() (
  export VITE_MGLABS_INPAINT_ORIGIN=http://127.0.0.1:17865
  export VITE_MGLABS_AI_LOCAL_ONLY=on VITE_MGLABS_AI_ALLOW_MEDIA=on
  export VITE_MGLABS_TEAM_FONTS=on VITE_MGLABS_PROTOTYPE_EDIT=on VITE_MGLABS_FORM_KITS=on
  export VITE_MGLABS_SITE_ORIGIN=https://site.example.org
  export OPENPENCIL_TEST_SERVER=app OPENPENCIL_TEST_MCP_PORT=17699 OPENPENCIL_TEST_PORT=17801
  node_modules/.bin/playwright test --workers=2 --project=openpencil --project=openpencil-webkit \
    --timeout 95000 --retries=0 --reporter=list \
    tests/e2e/editor/{controller,input,pilot,pilot-media,order-review.webkit,meeting-review.webkit,journeys.webkit,sources.webkit,inpaint.webkit,deck-demo.webkit,aurora.webkit,studio.webkit,delivery,handoff,devices.webkit}.spec.ts \
    tests/e2e/canvas/board/chrome.spec.ts "$@"
)
roles() {
  tests mglabs/{supply-profile,studio,audit-inbox,transfer-review,branch-review}.test.mjs packages/cloud/deploy/access.test.mjs
  tests mglabs/signed-inspector.test.mjs
  tests tests/app/editor/{fonts/team,handoff/{region-review,widget}}.test.ts
  tests "$cloud/integration/server/documents/"{pilot-cycle,requirements}.test.ts
  for task in offboard teams guest-flow password reviewers webhook reuse workshop distribute; do
    bun "$cloud/e2e/$task.mjs"
  done
  bun "$cloud/e2e/capacity.mjs" --mixed
  bun mglabs/acceptance/checkout-pixels.mjs
  bun mglabs/acceptance/photo-search.mjs
}
services() {
  : "${PAYLOAD_DIR:?Provide a Payload 3 installation with the SQLite adapter}"
  for task in local-model profiles landing mobile; do bun "mglabs/acceptance/$task.mjs"; done
  bun mglabs/acceptance/orders.mjs "$PAYLOAD_DIR"
}
case "${1:-local}" in
  local) bash mglabs/acceptance/regression145.sh; roles; browser; editor ;;
  roles) roles ;;
  browser) shift; browser "$@" ;;
  editor) editor ;;
  services) services ;;
  *) echo 'Expected local, roles, browser, editor or services' >&2; exit 2 ;;
esac
