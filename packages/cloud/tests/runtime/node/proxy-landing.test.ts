import { expect, test } from 'bun:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { repoPath } from '@open-pencil/test-support/paths'

test('corporate login opens the right document on the first real Node HTTP request', async () => {
  const { stdout } = await promisify(execFile)('node', [
    repoPath('packages/cloud/tests/helpers/proxy-landing.mjs')
  ])
  expect(stdout.trim()).toBe('OK')
})
