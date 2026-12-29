import { expect, test } from 'bun:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { repoPath } from '@open-pencil/test-support/paths'

test('Node accepts a bodyless DELETE and limits streamed POST bodies', async () => {
  const { stdout } = await promisify(execFile)('node', [
    repoPath('packages/cloud/tests/helpers/body-limit.mjs')
  ])
  expect(stdout.trim()).toBe('OK')
})
