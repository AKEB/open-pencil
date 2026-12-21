import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { colorToHex } from '@open-pencil/scene-graph/color'

import {
  auditLinkedStyles,
  auditPalette,
  resolveFinding
} from '@/app/editor/design-check/colour-variables'

test('a reviewer finds missing and stale styles without detaching the local brand or flagging matching typography', () => {
  const { graph, state } = createEditor()
  const page = state.currentPageId
  const style = graph.createNode('TEXT', page, {
    internalOnly: true,
    name: 'Price headline',
    sharedStyleType: 'TEXT',
    fontSize: 36
  })
  style.source.id = '12:44'
  const price = graph.createNode('TEXT', page, { text: '€55', textStyleId: '12:44', fontSize: 28 })
  graph.createNode('TEXT', page, { name: 'Approved', textStyleId: '12:44', fontSize: 36 })
  graph.createNode('RECTANGLE', page, { name: 'Draft', locked: true, fillStyleId: '5:0' })
  const badge = graph.createNode('RECTANGLE', page, { name: 'Member', strokeStyleId: '90:8' })
  const issues = auditLinkedStyles(graph, page)
  expect(issues).toHaveLength(2)
  expect(issues[0]).toMatchObject({ id: price.id, missing: false, style: 'Price headline' })
  expect(issues[1]).toMatchObject({ id: badge.id, missing: true, path: 'strokeStyleId' })
  expect(price.textStyleId).toBe('12:44')
  expect(price.fontSize).toBe(28)
  graph.updateNode(price.id, { fontSize: 36, textStyleId: '12:44' })
  expect(auditLinkedStyles(graph, page)).toHaveLength(1)
})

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

test('a designer corrects the price stroke, type size and card width independently and can undo a single fix', () => {
  const editor = createEditor()
  const { graph, state } = editor
  graph.addCollection({
    id: 'brand',
    name: 'Brand',
    modes: [{ modeId: 'day', name: 'Day' }],
    defaultModeId: 'day',
    variableIds: []
  })
  const ink = graph.createVariable('Ink', 'COLOR', 'brand', { r: 0, g: 0, b: 0, a: 1 })
  ink.scopes = ['STROKE']
  const size = graph.createVariable('Price', 'FLOAT', 'brand', 18)
  size.scopes = ['FONT_SIZE']
  const width = graph.createVariable('Tile', 'FLOAT', 'brand', 150)
  width.scopes = ['WIDTH_HEIGHT']
  const price = graph.createNode('TEXT', state.currentPageId, {
    text: '120 ₽',
    fontSize: 17,
    strokes: [
      {
        type: 'SOLID',
        visible: true,
        opacity: 1,
        weight: 1,
        align: 'CENTER',
        color: { r: 0.1, g: 0.1, b: 0.1, a: 1 }
      }
    ]
  })
  const card = graph.createNode('RECTANGLE', state.currentPageId, { width: 149, height: 150 })
  const scan = () => auditPalette(graph, state.currentPageId)
  const findings = scan()
  expect(findings.map((item) => item.path)).toEqual(['strokes/0/color', 'fontSize', 'width'])
  for (const item of findings) expect(resolveFinding(editor, item, 'bind')).toBe(true)
  expect(card.width).toBe(150)
  expect(price.fontSize).toBe(18)
  expect(price.boundVariables['strokes/0/color']).toBe(ink.id)
  editor.undo.undo()
  expect(card.width).toBe(149)
  expect(price.fontSize).toBe(18)
  expect(scan().map((item) => item.path)).toEqual(['width'])
})
