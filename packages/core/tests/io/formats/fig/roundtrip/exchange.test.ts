import { test, expect } from 'bun:test'

import { compareExchange } from '#core-tests/helpers/fig/prototype-audit'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { createFigDocumentSession } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

test('B27 · a returned design identifies modified copy and a deleted layer without disclosing the copy', async () => {
  await initCodec()
  const graph = new SceneGraph(),
    page = graph.getPages()[0].id
  const label = graph.createNode('TEXT', page, { text: 'Private invoice' })
  const badge = graph.createNode('RECTANGLE', page)
  const original = (await exportFigFile(graph)).slice().buffer
  expect(compareExchange(original.slice(0), original.slice(0))).toMatchObject({
    missing: [],
    changed: [],
    added: []
  })
  graph.updateNode(label.id, { text: 'Corrected invoice' })
  graph.deleteNode(badge.id)
  const diff = compareExchange(original, (await exportFigFile(graph)).slice().buffer)
  expect(diff.changed.some((k) => k.endsWith('/textData'))).toBe(true)
  expect(diff.missing.some((k) => k.endsWith('/layer'))).toBe(true)
  expect(JSON.stringify(diff)).not.toContain('invoice')
})

test('B26 · a catalog opened out of page order keeps 1200 labels and an edit on the last page', async () => {
  await initCodec()
  const g = new SceneGraph()
  const pages = [g.getPages()[0], g.addPage('Summer'), g.addPage('Winter')]
  for (const [i, page] of pages.entries()) {
    for (let j = 0; j < 400; j++)
      g.createNode('RECTANGLE', page.id, { name: i + ' / ' + j, x: j * 12, width: 10, height: 10 })
  }
  const session = createFigDocumentSession((await exportFigFile(g)).slice().buffer)
  const visible = session.pages.filter((p) => !p.internalOnly)
  const layers = (i: number) =>
    session.graph.getChildren(expectDefined(session.graphPageId(visible[i].id)))
  session.loadPage(visible[2].id)
  session.graph.updateNode(layers(2)[399].id, { name: 'Approved' })
  for (const i of [0, 1, 2]) session.loadPage(visible[i].id)
  const reopened = await parseFigFile((await exportFigFile(session.graph)).slice().buffer)
  for (const [i, page] of reopened.getPages().entries()) {
    expect(reopened.getChildren(page.id).map((n) => n.name)).toEqual(
      Array.from({ length: 400 }, (_, j) => (i === 2 && j === 399 ? 'Approved' : i + ' / ' + j))
    )
  }
  expect(reopened.getPages()).toHaveLength(3)
}, 30000)

test('B34 · a replaced, uniquely named heading is flagged for review without guessing between identical buttons', async () => {
  await initCodec()
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  function create(text: string) {
    return ['Private heading', 'Button', 'Button'].map((name) =>
      g.createNode('TEXT', page, { name, text })
    )
  }
  const old = create('before')
  const first = (await exportFigFile(g)).slice().buffer
  old.forEach((n) => g.deleteNode(n.id))
  create('after')
  const diff = compareExchange(first, (await exportFigFile(g)).slice().buffer)
  expect(diff.possibleReplacements).toHaveLength(1)
  expect(diff.possibleReplacements[0].changedFields).toContain('textData')
  expect(JSON.stringify(diff)).not.toContain('Private heading')
})
