import { test, expect } from 'bun:test'
import { execFileSync } from 'node:child_process'

import { manifests } from './manifest-revisions.mjs'
test('CI reviews exact committed manifests even with local edits and rejects branch names, missing blobs and traversal', async () => {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const [a, b] = await manifests('.', sha, sha, 'package.json')
  expect(a).toEqual(b)
  expect(a).toBe(execFileSync('git', ['show', sha + ':package.json'], { encoding: 'utf8' }))
  for (const [base, path] of [
    ['main', 'package.json'],
    [sha, '../package.json'],
    [sha, 'missing-manifest.json'],
    ['0'.repeat(40), 'package.json']
  ]) {
    await expect(manifests('.', base, sha, path)).rejects.toThrow()
  }
})
