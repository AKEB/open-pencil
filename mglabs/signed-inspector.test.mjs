import { expect, test } from 'bun:test'

import { repoPath } from '@open-pencil/test-support/paths'

import { approvedTeamWidget, verifiedCatalog } from '@/app/editor/handoff/widget-catalog'

import { signedFixture } from './acceptance/studio-fixture.mjs'

test('F170 F171 | the publisher signs the team inspector, a viewer consents and losing the role stops the running revision', async () => {
  const signer = await signedFixture()
  const source = signer.VITE_MGLABS_WIDGET_CATALOG
  const key = signer.VITE_MGLABS_WIDGET_SIGNER
  const verified = await verifiedCatalog(source, key, '[]')
  const other = await signedFixture()
  await expect(verifiedCatalog(other.VITE_MGLABS_WIDGET_CATALOG, key, '[]')).rejects.toThrow()
  const child = Bun.spawn(
    [
      process.execPath,
      repoPath('packages/cloud/tests/e2e/inspector-policy.mjs'),
      verified[0].manifest
    ],
    { stdout: 'pipe', stderr: 'inherit' }
  )
  const output = await new Response(child.stdout).text()
  expect(await child.exited).toBe(0)
  const { listed, replaced, restored } = JSON.parse(output)
  expect(approvedTeamWidget(verified, listed)).toBe(true)
  expect(approvedTeamWidget(verified, replaced)).toBe(false)
  expect(approvedTeamWidget(verified, restored)).toBe(true)
  const withdrawn = await verifiedCatalog(source, key, '["price@1"]')
  expect(approvedTeamWidget(withdrawn, restored)).toBe(false)
}, 90000)
