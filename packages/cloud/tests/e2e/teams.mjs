// Use a real quota window and only an isolated, disposable deployment.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

import { outcome } from '#cloud-tests/helpers/contract'
import { actor, testApp } from '#cloud-tests/integration/server/documents/publication-context'

const ctx = await testApp()
const windowMs = 60000
try {
  const { api } = ctx
  const create = (name) => outcome(api.workspaces.create({ body: { name, slug: name } }))
  const list = async () => (await api.workspaces.list()).workspaces.map((team) => team.id)
  const owner = await list()
  assert.deepEqual(owner, [ctx.workspaceId])
  const burst = await Promise.all(Array.from({ length: 31 }, (_, i) => create('studio-' + i)))
  const accepted = burst.filter((result) => result === 'ok')
  const rejected = burst.filter((result) => result.status === 429)
  assert.equal(accepted.length, 29)
  assert.equal(rejected.length, 2)
  const first = await list()
  assert.equal(new Set(first).size, 30)
  ctx.setActor({ userId: 'design-owner', name: 'Design', email: 'design@example.org' })
  assert.equal(await create('another-team'), 'ok')
  const other = await list()
  assert.equal(other.length, 1)
  assert.ok(!first.includes(other[0]))
  ctx.setActor(actor)
  await wait(windowMs + 1000)
  const retry = await create('studio-' + burst.findIndex((r) => r.status === 429))
  assert.equal(retry, 'ok')
  const final = await list()
  assert.equal(final.length, 31)
  assert.ok(first.every((id) => final.includes(id)))
  assert.ok(!final.includes(other[0]))
  process.stdout.write(
    JSON.stringify({
      criterion: 'F151',
      accepted: accepted.length,
      rejected: rejected.length,
      initial: owner.length,
      afterRetry: final.length,
      otherOwner: other.length,
      windowMs
    }) + '\n'
  )
} finally {
  await ctx.runtime.close()
}
