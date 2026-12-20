import { expect, test } from 'bun:test'

import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

import { creditLayers, savedChanges, savedLayerChanges } from '@/app/editor/handoff/saved-changes'

test('a developer sees just the nested price in two saved files. A different page edit and a local unsaved edit trigger no alert. A concurrent baseline replacement invalidates the result', async () => {
  await initCodec()
  const graph = new SceneGraph(),
    page = graph.getPages()[0].id
  const root = graph.createNode('FRAME', page, { name: 'Checkout' })
  const group = graph.createNode('FRAME', root.id, { name: 'Summary' })
  const price = graph.createNode('TEXT', group.id, { name: 'Price', text: '10' })
  const sibling = graph.createNode('TEXT', page, { text: 'Title' })
  for (const n of [root, group, price])
    graph.updateNode(n.id, {
      pluginData: [{ pluginId: 'mglabs-handoff', key: 'anchor', value: crypto.randomUUID() }]
    })
  const bytes = await exportFigFile(graph)
  graph.updateNode(sibling.id, { text: 'Changed another screen' })
  const another = await exportFigFile(graph)
  graph.updateNode(price.id, { text: '12' })
  const next = await exportFigFile(graph)
  graph.updateNode(root.id, { name: 'Draft only' })
  const source = {
    read: async () => ({ token: 'stable', versionId: 'one' }),
    open: async () => ({ bytes }),
    currentFile: async (revision: string) => (revision === 'two' ? another : next)
  }
  const signal = new AbortController().signal
  expect(await savedChanges(source, root, 'two', signal)).toEqual([])
  expect(await savedChanges(source, root, 'three', signal)).toEqual(['Price'])
  const [change] = await savedLayerChanges(source, root, 'three', signal)
  const edit = { author: 'Ada', createdAt: '2026-12-20T13:00:00Z', layerId: change.layerId }
  expect(
    creditLayers([change], [edit, { ...edit, author: 'Grace', layerId: 'unrelated' }])
  ).toEqual([{ name: 'Price', layerId: change.layerId, edit }])
  expect(creditLayers([change], [])[0].edit).toBeUndefined()
  await expect(
    savedChanges(
      { ...source, read: async () => ({ token: crypto.randomUUID(), versionId: 'one' }) },
      root,
      'three',
      signal
    )
  ).rejects.toThrow('Baseline replaced')
})
