#!/usr/bin/env bash
# Run from the checkout root with the workspace toolchain on PATH.
set -euo pipefail
case "${1:-local}" in
 pilot)
  bun mglabs/acceptance/project-cycle.mjs
  node --test packages/cloud/deploy/recovery/recovery.test.mjs
  MGLABS_TEST_TRANSPORT=memory bun test --timeout 90000 packages/cloud/tests/integration/server/auth/{audit-feed,organization,proxy-sso}.test.ts
  bun test --timeout 90000 tests/app/automation/bridge/handlers/save.test.ts packages/core/tests/text/font/manager.test.ts
  bun test --timeout 90000 packages/cloud/tests/integration/server/{db/{expand,database},documents/{owner-links,pilot-cycle,requirements}}.test.ts
  bun test --timeout 90000 mglabs/{admission,forms,model-gateway,branding,signed-inspector}.test.mjs tests/app/editor/handoff/{controllers,deck,return-slides,youtube,github-library,region-review}.test.ts
  ;;
 local)
  bun test --timeout 90000 mglabs/{admission,model-gateway,supply,supply-profile,desktop-gate,audit-inbox,siem,transfer-review,transfer,interchange,xd,studio,signed-inspector,forms,branch-review}.test.mjs packages/cloud/deploy/access.test.mjs
  bun test --timeout 90000 packages/cloud/tests/integration/server/documents/{requirements,pilot-cycle,owner-links,password,presentation,access,issuance,baselines}.test.ts
  bun test --timeout 90000 tests/app/editor/{handoff,fonts/team.test.ts} tests/app/cloud/versions tests/app/ai/models packages/core/tests/editor/figjam
  BUN_HEAVY_TESTS=true bun test --timeout 90000 packages/core/tests/io/formats/{pdf,pptx,raster,svg,design-tokens} packages/core/tests/{layout,library,text,vector} packages/scene-graph/tests/{components,instances,variables}
  bun test --timeout 90000 packages/collab/tests tests/app/collab
  bun test --timeout 90000 mglabs/{accepted-workflows,approved-components,campaign-roundtrip,manifest-revisions,site,library-ci,catalog,branding}.test.mjs
  BUN_HEAVY_TESTS=true bun test --timeout 90000 packages/core/tests/io/formats/{drawio,fig,pen}
  BUN_HEAVY_TESTS=true bun test --timeout 90000 packages/core/tests/editor/{actions,geometry,selection,style,prototype,components} packages/core/tests/figma-api/components/checkout.test.ts packages/scene-graph/tests/{shared-styles.test.ts,paints,strokes.test.ts,world-transform.test.ts,connectors} tests/app/{comments,libraries/{kits,storage-catalog,service-update}.test.ts,cloud/links.test.ts}
  bun test --timeout 90000 packages/cloud/tests/integration/server/{community/routes,documents/{presenter,team-templates,campaign-proof,studio-teams,timer,music},quota/limit,workspaces/{routes,members},sharing/capabilities/service}.test.ts
  bun packages/cloud/tests/e2e/reconnect.mjs
  ;;
 network)
  export MGLABS_APACHE_DRILL=1
  bun test --timeout 90000 tests/app/integrations/tracker.test.ts tests/app/integrations/catalogue.test.ts tests/integration/collab/cloud/edits.test.ts mglabs/developer.test.mjs packages/cloud/tests/integration/server/auth/audit-feed.test.ts packages/cloud/tests/integration/server/documents/presentation.test.ts
  bash mglabs/acceptance/regression166.sh roles
  bash mglabs/acceptance/regression166.sh browser
  ;;
 pages)
  : "${2:?local fig file}" "${3:?new or resumable checkpoint}"
  while true; do
    code=0
    bun mglabs/acceptance/page-walk.mjs "$2" "$3" "${4:-6500}" || code=$?
    if [[ "$code" != 75 ]]; then exit "$code"; fi
  done
  ;;
 *) echo 'Use pilot, local, network or pages' >&2; exit 2 ;;
esac
