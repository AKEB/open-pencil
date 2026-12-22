// Two independent sessions, synthetic data and a loopback model. No production input.
import assert from 'node:assert/strict'

import { testApp } from '#cloud-tests/integration/server/documents/publication-context'

import { repoPath } from '@open-pencil/test-support/paths'

const emulate = process.argv.includes('--emulate-model')
const preload = emulate ? ['--preload', repoPath('mglabs', 'acceptance', 'model-fixture.mjs')] : []
const ctx = await testApp()
try {
  const alice = ctx.api.documents
  const create = async (name) =>
    (await alice.create({ params: { workspaceId: ctx.workspaceId }, body: { name } })).document.id
  const source = await create('Private source')
  const copy = await create('New consultation')
  const bob = { userId: 'bob', email: 'bob@example.org', name: 'Bob' }
  await ctx.runtime.database
    .insertInto('workspaceMember')
    .values({ workspaceId: ctx.workspaceId, userId: bob.userId, role: 'editor' })
    .execute()
  const templates = (file, kind, body) =>
    ctx.app.request(
      '/api/v1/documents/' + file + '/templates/' + kind,
      body
        ? {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
          }
        : {}
    )
  const publish = async (kind, content) => {
    const data = { name: 'Studio', content, revision: null }
    const response = await templates(source, kind, data)
    assert.equal(response.status, 200)
    assert.equal((await templates(source, kind, data)).status, 409)
    return (await response.json()).items[0].revision
  }
  const instruction =
    'Create a consultation booking form with fields Visitor and Date. Date is the dateField. Review before confirmation. Receipt Booked.'
  const first = await publish('formPrompt', instruction)
  const palette = await publish(
    'brandLayout',
    JSON.stringify({
      background: '#ffffff',
      foreground: '#111111',
      accent: '#440077',
      font: 'Inter'
    })
  )
  const neighbour = await ctx.api.workspaces.create({ body: { name: 'Private brand' } })
  const other = (
    await alice.create({
      params: { workspaceId: neighbour.workspace.id },
      body: { name: 'Separate library' }
    })
  ).document.id
  const hidden = JSON.stringify({
    background: '#ffffff',
    foreground: '#111111',
    accent: '#770000',
    font: 'Roboto'
  })
  assert.equal(
    (await templates(other, 'brandLayout', { name: 'Studio', content: hidden, revision: null }))
      .status,
    200
  )
  ctx.setActor(bob)
  assert.equal((await templates(other, 'brandLayout')).status, 404)
  const load = async (kind, rev) => {
    const response = await templates(copy, kind)
    assert.equal(response.status, 200)
    const item = (await response.json()).items.find((i) => i.revision === rev)
    assert.deepEqual(Object.keys(item).sort(), ['content', 'name', 'revision'])
    return item.content
  }
  const request = await load('formPrompt', first)
  const theme = await load('brandLayout', palette)
  assert.equal(request, instruction)
  assert.notEqual(theme, hidden)
  assert.equal((await (await templates(copy, 'brandLayout')).json()).items.length, 1)
  const client = Bun.spawn([process.execPath, ...preload, repoPath('mglabs', 'team-reuse.mjs')], {
    stdin: new Blob([JSON.stringify({ theme, request })]),
    stderr: 'inherit',
    stdout: 'inherit'
  })
  assert.equal(await client.exited, 0)
  await ctx.runtime.database
    .deleteFrom('workspaceMember')
    .where('workspaceId', '=', ctx.workspaceId)
    .where('userId', '=', bob.userId)
    .execute()
  for (const kind of ['formPrompt', 'brandLayout'])
    assert.equal((await templates(copy, kind)).status, 404)
  process.stdout.write(
    'PASS team reuse with ' +
      (emulate ? 'emulated OpenAI endpoint' : 'Qwen3') +
      ', two identities, independent form, theme, conflict and withdrawal\n'
  )
} finally {
  await ctx.runtime.close()
}
