import assert from 'node:assert/strict'

import { SceneGraph } from '@open-pencil/scene-graph'
import { WHITE } from '@open-pencil/scene-graph/constants'
import { repoPath } from '@open-pencil/test-support/paths'

import { findPhotos, thumbnail, teamPhotoAccess } from '@/app/editor/handoff/photo-search'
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
