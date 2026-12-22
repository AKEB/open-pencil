import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

import { actor, testApp } from '#cloud-tests/integration/server/documents/publication-context'

import { imageDataURL } from '@open-pencil/scene-graph/images'
import { repoPath } from '@open-pencil/test-support/paths'

const guest = { userId: 'guest', name: 'Visitor', email: 'visitor@example.org' }

const { SceneGraph } = await import('@open-pencil/scene-graph')
const { parsePrototypeExpression } = await import('@open-pencil/scene-graph/variables')
const { presentation } = await import(repoPath('src/app/editor/handoff/presentation.ts'))
const graph = new SceneGraph()
const page = graph.getPages()[0].id
graph.addCollection({
  id: 'rooms',
  name: 'Rooms',
  defaultModeId: 'normal',
  modes: [{ modeId: 'normal', name: 'Normal' }],
  variableIds: []
})
graph.addVariable({
  id: 'n',
  collectionId: 'rooms',
  type: 'FLOAT',
  name: 'Guests',
  valuesByMode: { normal: 2 },
  description: '',
  hiddenFromPublishing: false,
  codeSyntax: {}
})
const screen = (name, x) => graph.createNode('FRAME', page, { x, name, width: 320, height: 200 })
const start = screen('Check', 0),
  family = screen('Family', 420),
  pair = screen('Double', 840)
const choose = {
  kind: 'CONDITIONAL',
  branches: [
    {
      condition: parsePrototypeExpression(graph, '{Guests} > 2', 'BOOLEAN'),
      actions: [{ kind: 'NAVIGATE', target: family.id }]
    },
    { actions: [{ kind: 'NAVIGATE', target: pair.id }] }
  ]
}
const add = {
  kind: 'SET_VARIABLE',
  variableId: 'n',
  value: parsePrototypeExpression(graph, '{Guests} + 1', 'FLOAT')
}
graph.createNode('RECTANGLE', start.id, {
  x: 0,
  y: 0,
  width: 120,
  height: 80,
  prototypeRules: [{ trigger: 'ON_CLICK', actions: [choose] }]
})
graph.createNode('RECTANGLE', start.id, {
  x: 180,
  y: 0,
  width: 120,
  height: 80,
  prototypeRules: [{ trigger: 'ON_CLICK', actions: [add, choose] }]
})
const store = {
  graph,
  state: { currentPageId: page, sceneVersion: 1 },
  renderExportImage: async () => execFileSync('magick', ['-size', '320x200', 'xc:red', 'png:-'])
}
const reader = globalThis.FileReader
try {
  globalThis.FileReader = class {
    async readAsDataURL(blob) {
      this.result = imageDataURL(new Uint8Array(await blob.arrayBuffer()))
      this.onload()
    }
  }
  const delivery = await presentation(store, start.id, false)
  assert.deepEqual(delivery.omissions, [])

  const ctx = await testApp(actor, true)
  try {
    const { document: doc } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Confidential order' }
    })
    const path = '/api/presentations/manage/' + doc.id
    const post = (suffix, data) =>
      ctx.app.request(path + suffix, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })

    const startSlide = delivery.slides[0]
    assert.deepEqual(
      startSlide.links.map((l) => delivery.names[l.to]),
      ['Double', 'Family']
    )
    const response = await post('', { hours: 1, screens: delivery.slides })
    assert.equal(response.status, 200)
    const { token } = await response.json()
    const read = () =>
      ctx.app.request('/api/presentations/' + token + '/play?start=0', {
        headers: { 'sec-fetch-dest': 'document' }
      })
    ctx.setActor(guest)
    assert.equal((await read()).status, 404)
    ctx.setActor(actor)
    assert.equal((await post('/guest', { token, guestId: guest.userId })).status, 200)
    ctx.setActor(guest)
    const show = await read()
    assert.equal(show.status, 200)
    const body = await show.text()
    assert.ok(!body.includes('Guests') && !body.includes('Confidential order'))
    const base = '/api/presentations/' + token + '/'
    const screen = async (path) =>
      ctx.app.request(path, { headers: { 'sec-fetch-dest': 'iframe' } })
    const home = await screen(base + '0')
    assert.equal(home.status, 200)
    const links = [...(await home.text()).matchAll(/href="([^"]+\?trail=0)"/g)].map((m) => m[1])
    assert.deepEqual(
      links,
      startSlide.links.map((l) => base + l.to + '?trail=0')
    )
    for (const href of links) {
      const target = await screen(href)
      assert.equal(target.status, 200)
      assert.match(await target.text(), /data-restart/)
    }
    ctx.setActor(actor)
    assert.equal((await post('/guest', { token, guestId: null })).status, 200)
    ctx.setActor(guest)
    assert.equal((await read()).status, 404)
    for (const href of links) assert.equal((await screen(href)).status, 404)
    console.log('PASS F026 T154 booking compiler, 2 destinations, guest denied, admitted, revoked')
  } finally {
    await ctx.runtime.close()
  }
} finally {
  if (reader) globalThis.FileReader = reader
  else delete globalThis.FileReader
}
