import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { formRegions, parseRows } from '@/app/editor/handoff/fields'

test('an incomplete price is allowed but shifting prices into another column is refused', () => {
  expect(parseRows('Sku\tPrice\r\nA\t4\r\nB\t\r\n')).toEqual([
    ['Sku', 'Price'],
    ['A', '4'],
    ['B', '']
  ])
  for (const bad of [
    'A\tA\nx\ty',
    'Sku\tPrice\nx',
    'Sku\n' + 'A'.repeat(101),
    'Sku\n' + 'A\n'.repeat(51),
    'Sku\n',
    'Sku\t\n1\t2'
  ])
    expect(parseRows(bad)).toBeUndefined()
})
test('a catalogue behind a hidden or clipped parent is excluded from playback', () => {
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, { width: 200, height: 400 })
  const panel = g.createNode('FRAME', frame.id, { width: 200, height: 200, clipsContent: true })
  const rect = g.createNode('RECTANGLE', panel.id, {
    width: 200,
    height: 200,
    pluginData: [{ pluginId: 'mglabs-handoff', key: 'records', value: 'Sku\nPrivate' }]
  })
  expect(formRegions(g, frame)[0].rows).toEqual([['Sku'], ['Private']])
  g.updateNode(rect.id, { y: 1 })
  expect(formRegions(g, frame)).toEqual([])
  g.updateNode(rect.id, { y: 0 })
  g.updateNode(panel.id, { visible: false })
  expect(formRegions(g, frame)).toEqual([])
})

test('orders become repeatable cards, an empty refresh stays empty and no hidden customer column leaks into the shared view', async () => {
  const { orderSource } = await import('@/app/editor/handoff/order-source')
  const { parseFigFile, exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  await initCodec()
  const g = new SceneGraph()
  const root = g.createNode('FRAME', g.getPages()[0].id, { width: 300, height: 400 })
  const box = g.createNode('RECTANGLE', root.id, { width: 200, height: 240 })
  const load = (items: unknown[]) => {
    const value = orderSource(JSON.stringify({ columns: ['order', 'total'], items }))
    g.updateNode(box.id, {
      pluginData: [
        { pluginId: 'mglabs-handoff', key: 'cards', value: '1' },
        { pluginId: 'mglabs-handoff', key: 'records', value }
      ]
    })
  }
  const one = { order: 'A42', total: 0, email: 'Private' },
    two = { order: 'B41', total: 300 }
  load([one, two])
  const expected = {
    cards: true,
    rows: [
      ['order', 'total'],
      ['A42', '0'],
      ['B41', '300']
    ]
  }
  expect(formRegions(g, root)[0]).toMatchObject(expected)
  expect(JSON.stringify(box.pluginData)).not.toContain('Private')
  expect(() => load([one, { order: 'Missing price' }])).toThrow()
  expect(formRegions(g, root)[0]).toMatchObject(expected)
  load([])
  expect(formRegions(g, root)[0]).toMatchObject({ cards: true, rows: [['order', 'total']] })
  load([two])
  expect(() => load([{ order: 'Bad\nrow', total: 2 }])).toThrow()
  const saved = await parseFigFile((await exportFigFile(g)).slice().buffer)
  expect(formRegions(saved, saved.getChildren(saved.getPages()[0].id)[0])[0]).toMatchObject({
    cards: true,
    rows: [
      ['order', 'total'],
      ['B41', '300']
    ]
  })
})
