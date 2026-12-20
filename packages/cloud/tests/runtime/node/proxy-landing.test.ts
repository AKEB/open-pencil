import { expect, test } from 'bun:test'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

test('corporate login opens the right document on the first real Node HTTP request', async () => {
  const { stdout } = await promisify(execFile)('node', [
    fileURLToPath(new URL('../../helpers/proxy-landing.mjs', import.meta.url))
  ])
  expect(stdout.trim()).toBe('OK')
})
