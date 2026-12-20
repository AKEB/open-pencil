import assert from 'node:assert/strict'

import { testApp, actor } from '#cloud-tests/integration/server/documents/publication-context'

import { repoPath } from '@open-pencil/test-support/paths'

async function client(input) {
  const proc = Bun.spawn([process.execPath, repoPath('mglabs', 'acceptance', 'distribute.mjs')], {
    stdin: new Blob([JSON.stringify(input)]),
    stdout: 'pipe',
    stderr: 'inherit'
  })
  const text = await new Response(proc.stdout).text()
  assert.equal(await proc.exited, 0)
  return JSON.parse(text)
}
const source = await client({})
const ctx = await testApp()
try {
  const create = async (name) =>
    (await ctx.api.documents.create({ params: { workspaceId: ctx.workspaceId }, body: { name } }))
      .document.id
  const master = await create('Producer'),
    one = await create('Mobile'),
    two = await create('Tablet')
  const guest = { userId: 'bob', name: 'Bob', email: 'bob@example.org' }
  await ctx.runtime.database
    .insertInto('workspaceMember')
    .values({ workspaceId: ctx.workspaceId, userId: guest.userId, role: 'editor' })
    .execute()
  async function request(file, kind, update) {
    const response = await ctx.app.request(
      '/api/v1/documents/' + file + '/templates/' + kind,
      update
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(update)
          }
        : {}
    )
    assert.equal(response.status, 200)
    return (await response.json()).items
  }
  const release = (kind, content, revision = null) =>
    request(master, kind, { name: 'Onboarding', content, revision })
  const [board] = await release('board', source.board)
  const [rule] = await release('motionRules', source.first)
  ctx.setActor(guest)
  const [layout] = await request(one, 'board')
  const [a] = await request(one, 'motionRules')
  const [b] = await request(two, 'motionRules')
  ctx.setActor(actor)
  const [replacement] = await release('motionRules', source.second, rule.revision)
  assert.notEqual(rule.revision, replacement.revision)
  await release('board', null, board.revision)
  ctx.setActor(guest)
  const [newer] = await request(one, 'motionRules')
  assert.deepEqual(await request(two, 'board'), [])
  const result = await client({
    board: layout.content,
    one: a.content,
    two: b.content,
    newer: newer.content
  })
  assert.deepEqual(result, { durations: [300, 300], cards: 3 })
  process.stdout.write(
    'PASS two project copies, update and undo, withdrawn board, independent editable files\n'
  )
} finally {
  await ctx.runtime.close()
}
