import { test, expect } from 'bun:test'

import { createEditor, ReadOnlyDocumentError } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { categories, notes, liveProperties } from '@/app/editor/handoff/annotations'

const note = { text: 'Проверить ширину', category: 'ui', pins: ['geometry/width', 'layout/gap'] }
const group = { name: 'UI', color: '#112233' }
function setup() {
  const editor = createEditor()
  const graph = editor.graph
  const node = graph.createNode('FRAME', editor.state.currentPageId, {
    name: 'Demo',
    width: 144,
    layoutMode: 'VERTICAL',
    itemSpacing: 12
  })
  editor.startInspect()
  editor.writeHandoff([
    { id: graph.rootId, key: 'category:ui', value: JSON.stringify(group) },
    { id: node.id, key: 'note:1', value: JSON.stringify(note) }
  ])
  return { editor, graph, node }
}
test('live pins survive missing properties and category removal, undo and reader restrictions', () => {
  const { editor, graph, node } = setup()
  expect(liveProperties(graph, node).get('layout/gap')).toBe('12px')
  editor.writeHandoff([{ id: graph.rootId, key: 'category:ui', value: null }])
  expect(categories(graph).size).toBe(0)
  expect(notes(node).get('note:1')).toEqual(note)
  editor.leaveCanvasView()
  editor.undoAction()
  expect(categories(graph).get('ui')).toEqual(group)
  editor.updateNodeWithUndo(node.id, { width: 200, layoutMode: 'NONE' })
  expect(liveProperties(graph, node).get('geometry/width')).toBe('200px')
  expect(liveProperties(graph, node).has('layout/gap')).toBe(false)
  editor.writeHandoff([{ id: node.id, key: 'note:1', value: null }])
  expect(notes(node).size).toBe(0)
  editor.undoAction()
  expect(notes(node).get('note:1')).toEqual(note)
  editor.setReadOnly(true)
  editor.startInspect()
  expect(() => editor.writeHandoff([{ id: node.id, key: 'note:1', value: null }])).toThrow(
    ReadOnlyDocumentError
  )
})
test('two fig saves preserve categories, note pins, native labels and unsupported fields', async () => {
  await initCodec()
  const { graph, node } = setup()
  const raw = [
    {
      label: 'Native',
      properties: [{ type: 'WIDTH' }, { type: 'GRID_ROW_COUNT' }],
      offset: { x: 12, y: 15 }
    }
  ]
  node.source = { ...node.source, fig: { ...node.source.fig, rawNodeFields: {} } }
  node.source.fig.rawNodeFields.annotations = raw
  let reopened = graph
  for (let i = 0; i < 2; i++) {
    reopened = await parseFigFile((await exportFigFile(reopened)).slice().buffer)
    const frame = [...reopened.nodes.values()].find((n) => n.name === 'Demo')
    if (!frame) throw new Error('Missing frame')
    expect(categories(reopened).get('ui')).toEqual(group)
    expect(notes(frame).get('note:1')).toEqual(note)
    expect(notes(frame).get('fig:0')?.pins).toEqual(['geometry/width', 'fig/GRID_ROW_COUNT'])
    expect(frame.source.fig.rawNodeFields.annotations).toEqual(raw)
  }
})
