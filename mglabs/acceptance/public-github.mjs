import assert from 'node:assert/strict'

import { personalLibraries } from '@/app/editor/handoff/github-library'

const github = personalLibraries((url, options) => {
  assert.equal(new Headers(options.headers).has('authorization'), false)
  return fetch(url, options)
})
const a = github.connectPublic('vuejs'),
  b = github.connectPublic('vitejs')
for (const [org, repo] of [
  [a, 'pinia'],
  [b, 'vite']
]) {
  const { names } = await github.list(org)
  assert.ok(names.includes(repo))
  assert.ok(!names.includes(org === a ? 'vite' : 'pinia'))
  const result = await fetch('https://api.github.com/repos/' + org + '/' + repo + '/commits/HEAD')
  assert.equal(result.status, 200)
  const { sha } = await result.json()
  if (org === b) {
    await assert.rejects(github.read(a, repo, 1, sha, 'package.json'))
    const pending = github.list(a)
    github.disconnect(a)
    await assert.rejects(pending)
    await assert.rejects(github.list(a))
    assert.deepEqual(github.names(), [b])
  }
  const pkg = JSON.parse(await github.read(org, repo, 1, sha, 'package.json'))
  assert.ok(pkg.name || pkg.private)
  console.warn('PASS', org, repo, sha)
}
github.clear()
