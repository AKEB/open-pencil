import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { colorToHex } from '@open-pencil/scene-graph/color'

import { auditPalette, resolveFinding } from '@/app/editor/design-check/colour-variables'

test('a designer binds an off-brand button, exempts a partner mark, rejects a stale fix and undoes without affecting other colours', () => {
  const editor = createEditor()
  const { graph, state } = editor
  graph.addCollection({
    id: 'brand',
    name: 'Brand',
    modes: [{ modeId: 'day', name: 'Day' }],
    defaultModeId: 'day',
    variableIds: []
  })
  graph.createVariable('Red', 'COLOR', 'brand', { r: 1, g: 0, b: 0, a: 1 })
  const token = graph.createVariable('Blue', 'COLOR', 'brand', { r: 0, g: 0, b: 1, a: 1 })
  function add(name: string, parent = state.currentPageId) {
    return graph.createNode('RECTANGLE', parent, {
      name,
      fills: [{ type: 'SOLID', visible: true, opacity: 1, color: { r: 0, g: 0.04, b: 0.92, a: 1 } }]
    })
  }
  const button = add('Button'),
    logo = add('Partner')
  add('Protected', graph.createNode('FRAME', state.currentPageId, { locked: true }).id)
  add('Confidential', graph.createNode('GROUP', state.currentPageId, { visible: false }).id)
  const scan = () => auditPalette(graph, state.currentPageId)
  const results = scan()
  expect(results.map((x) => x.name)).toEqual(['Button', 'Partner'])
  expect(results[0].variableId).toBe(token.id)
  expect(resolveFinding(editor, results[1], 'ignore')).toBe(true)
  expect(scan().length).toBe(1)
  expect(resolveFinding(editor, results[0], 'bind')).toBe(true)
  expect(button.boundVariables['fills/0/color']).toBe(token.id)
  expect(scan()).toEqual([])
  editor.undo.undo()
  expect(scan().length).toBe(1)
  expect(button.boundVariables['fills/0/color']).toBeUndefined()
  graph.updateNode(button.id, {
    fills: [{ ...button.fills[0], color: { r: 0.9, g: 0, b: 0, a: 1 } }]
  })
  expect(resolveFinding(editor, results[0], 'bind')).toBe(false)
  expect(colorToHex(button.fills[0].color)).toBe('#E60000')
  const ignored = auditPalette(graph, state.currentPageId, true).find((item) => item.id === logo.id)
  if (!ignored) throw new Error('Expected exception')
  expect(resolveFinding(editor, ignored, 'restore')).toBe(true)
  expect(scan().length).toBe(2)
})
