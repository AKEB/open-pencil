#!/usr/bin/env bash
# From the checkout root. Requires Bun, Node and the local workspace dependencies.
# The optional Apache drill requires a locally installed httpd.
set -euo pipefail
export BUN_HEAVY_TESTS=true
check() { bun test --timeout 90000 "$@"; }
check mglabs/*.test.mjs
check packages/cloud/tests/integration/server/{auth/{audit-feed,organization,proxy-sso},documents/{access,issuance,music,owner-links,password,presentation,requirements,timer}}.test.ts packages/cloud/tests/runtime/node/proxy-landing.test.ts
check packages/cloud/tests/integration/{server/db,services}
node --test packages/cloud/deploy/recovery/recovery.test.mjs
check packages/collab/tests tests/app/collab
check packages/core/tests/io/formats/{drawio,fig,pdf,pen,pptx,raster,svg}
check packages/core/tests/{layout,library,text,vector} packages/vue/tests/controls/typography
check packages/scene-graph/tests/{components,instances,variables}
check tests/app/editor/handoff tests/app/ai/models
check packages/mcp/tests/{auth.test.ts,server,tool} tests/app/automation
check packages/cli/tests/commands/export

check packages/cloud/tests/integration/server/{community/routes,collaboration/relay,documents/{presenter,team-templates,campaign-proof,studio-teams,baselines},quota/limit,workspaces/{routes,members},sharing/capabilities/service}.test.ts
check packages/scene-graph/tests/{shared-styles.test.ts,paints,strokes.test.ts,world-transform.test.ts,connectors}
check packages/core/tests/{editor,figma-api/components/checkout.test.ts,io/formats/design-tokens}
check tests/app/{libraries/{kits,storage-catalog,service-update}.test.ts,integrations/{tracker,catalogue}.test.ts,comments,cloud/versions,cloud/links.test.ts,document,ai/chat/submission/use.test.ts} tests/integration/collab/cloud/edits.test.ts
check packages/cli/tests/commands/lint.test.ts
