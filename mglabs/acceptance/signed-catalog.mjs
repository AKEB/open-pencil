import { spawnSync } from 'node:child_process'

import { signedFixture } from './studio-fixture.mjs'

// Use a new local editor and an ephemeral test signer. Never reuse a live catalog.
const fixture = await signedFixture()
const result = spawnSync(
  'node_modules/.bin/playwright',
  [
    'test',
    '--workers=1',
    '--project=openpencil',
    '--project=openpencil-webkit',
    '--timeout=90000',
    '--retries=0',
    '--reporter=list',
    '--output=scratch/signed-catalog',
    'tests/e2e/editor/meeting-review.webkit.spec.ts',
    '-g',
    'F170 F171 ·'
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      OPENPENCIL_TEST_REUSE_SERVER: '0',
      OPENPENCIL_TEST_SERVER: 'app',
      OPENPENCIL_TEST_PORT: '17843',
      OPENPENCIL_TEST_MCP_PORT: '17743',
      VITE_MGLABS_WIDGET_SIGNER: fixture.VITE_MGLABS_WIDGET_SIGNER,
      VITE_MGLABS_WIDGET_CATALOG: fixture.VITE_MGLABS_WIDGET_CATALOG,
      VITE_MGLABS_WIDGET_REVOKED: '[]',
      MGLABS_SIGNED_REVIEW: '1'
    }
  }
)
if (result.error) throw result.error
process.exitCode = result.status ?? 1
