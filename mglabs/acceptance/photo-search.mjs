import assert from 'node:assert/strict'

import { SceneGraph } from '@open-pencil/scene-graph'
import { WHITE } from '@open-pencil/scene-graph/constants'
import { repoPath } from '@open-pencil/test-support/paths'

import {
  findPhotos,
  thumbnail,
  teamPhotoAccess,
  rankedPhotos
} from '@/app/editor/handoff/photo-search'
const { testApp } = await import(
  repoPath('packages/cloud/tests/integration/server/documents/publication-context.ts')
)
const ctx = await testApp()
try {
  const docs = ctx.api.documents
  const second = await ctx.api.workspaces.create({ body: { name: 'Blue', slug: 'blue-workspace' } })
  const third = await ctx.api.workspaces.create({
    body: { name: 'Private', slug: 'private-space' }
  })
  const projects = []
  const editor = { userId: 'searcher', name: 'Designer', email: 'designer@example.org' }
  const red = ctx.workspaceId
  for (const workspaceId of [red, second.workspace.id, third.workspace.id]) {
    const { document } = await docs.create({ params: { workspaceId }, body: { name: 'Posters' } })
    if (workspaceId !== third.workspace.id)
      await ctx.runtime.database
        .insertInto('workspaceMember')
        .values({ workspaceId, userId: editor.userId, role: 'editor' })
        .execute()
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    for (const visible of [true, false]) {
      const key = visible ? 'public' : 'hidden'
      graph.images.set(key, new Uint8Array([1]))
      graph.createNode('RECTANGLE', page, {
        visible,
        name: key,
        fills: [{ type: 'IMAGE', imageHash: key, color: WHITE, visible: true, opacity: 1 }]
      })
    }
    const grant = async () =>
      teamPhotoAccess((await docs.access({ params: { documentId: document.id } })).access)
    projects.push({ graph, page, grant })
  }
  ctx.setActor(editor)
  const pixels = { width: 32, height: 32, data: new Uint8ClampedArray(4096).fill(230) }
  const mask = new Uint8ClampedArray(4096)
  mask.fill(255, 128, 256)
  const query = thumbnail(pixels, mask)
  let reads = 0
  const scan = () =>
    Promise.all(
      projects.map((p) =>
        findPhotos(p, query, async () => {
          reads++
          return pixels
        })
      )
    )
  const results = await scan()
  assert.deepEqual(
    results.map((items) => items.map((r) => r.hash)),
    [['public'], ['public'], []]
  )
  assert.equal(reads, 2)
  const remove = () =>
    ctx.runtime.database
      .deleteFrom('workspaceMember')
      .where('workspaceId', '=', red)
      .where('userId', '=', editor.userId)
      .execute()
  const revoked = await findPhotos(projects[0], query, async () => {
    await remove()
    return pixels
  })
  assert.deepEqual(revoked, [])
  assert.deepEqual(
    (await scan()).map((items) => items.length),
    [0, 1, 0]
  )
  assert.equal(reads, 3)
  process.stdout.write(
    '2 projects, private exclusion, hidden match, mid-search removal and new query passed\n'
  )
} finally {
  await ctx.runtime.close()
}

// Six patterns, five near duplicates of each, plus a private exact match.
function sample(kind, delta) {
  const data = new Uint8ClampedArray(48 * 48 * 4)
  for (let i = 0; i < 48 * 48; i++) {
    const x = i % 48,
      y = Math.floor(i / 48)
    const a = ([x, y, x + y, x - y, Math.max(x, y), Math.min(x, y)][kind] + 48) % 16 < 8
    data.set([a ? 220 : 10, a ? 40 + delta : 210, a ? 120 : 25, 255], 4 * i)
  }
  return { width: 48, height: 48, data }
}
const g = new SceneGraph()
const page = g.getPages()[0].id
const grant = async () => true
for (let kind = 0; kind < 6; kind++)
  for (const delta of [3, 10, 17, 24, 31]) {
    const hash = kind + '-' + delta
    g.images.set(hash, new Uint8Array([kind, delta]))
    g.createNode('RECTANGLE', page, {
      fills: [{ type: 'IMAGE', imageHash: hash, color: WHITE, opacity: 1, visible: true }]
    })
  }
for (let kind = 0; kind < 6; kind++) {
  const found = await findPhotos(
    { graph: g, page, grant },
    thumbnail(sample(kind, 0)),
    async ([k, d]) => sample(k, d)
  )
  const ready = found.map((item) => ({ ...item, grant, tab: 'public', active: () => true }))
  ready.push({
    ...ready[0],
    tab: 'withdrawn',
    score: 100,
    hash: 'private',
    grant: async () => false
  })
  const ranked = await rankedPhotos(ready)
  assert.ok(!ranked.some((item) => item.hash === 'private'))
  assert.equal(ranked.slice(0, 5).filter((item) => item.hash.startsWith(kind + '-')).length, 5)
}
process.stdout.write(
  'PASS 6 labelled queries, 30/30 relevant top-five slots, 0 withdrawn matches\n'
)
