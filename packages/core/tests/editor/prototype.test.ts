import { expect, test } from 'bun:test'

import { createEditor, resolveEditorProfile, ReadOnlyDocumentError } from '@open-pencil/core'

test('inspect is local to the canvas and cannot elevate viewer rights', () => {
  const editor = createEditor()
  const frame = editor.graph.createNode('FRAME', editor.state.currentPageId)
  editor.startInspect()
  expect(resolveEditorProfile(editor.state).edits).toBe(false)
  editor.select([frame.id])
  expect(editor.state.selectedIds.has(frame.id)).toBe(true)
  expect(() => editor.updateNodeWithUndo(frame.id, { prototypeClick: 'back' }, 'Link')).toThrow(
    ReadOnlyDocumentError
  )
  editor.leaveCanvasView()
  expect(resolveEditorProfile(editor.state).edits).toBe(true)
  editor.setReadOnly(true)
  editor.startInspect()
  editor.leaveCanvasView()
  expect(resolveEditorProfile(editor.state).edits).toBe(false)
  editor.dispose()
})

test('duplicating two screens relinks their nested buttons and keeps the links through redo', () => {
  const editor = createEditor()
  const { graph, state } = editor
  const a = graph.createNode('FRAME', state.currentPageId)
  const b = graph.createNode('FRAME', state.currentPageId)
  const button = graph.createNode('RECTANGLE', a.id, {
    prototypeClick: b.id,
    prototypeRules: [{ trigger: 'ON_HOVER', actions: [{ kind: 'OVERLAY', target: b.id }] }]
  })
  editor.select([a.id, b.id])
  editor.duplicateSelected()
  const [first, second] = [...state.selectedIds]
  expect(graph.getChildren(first)[0].prototypeClick).toBe(second)
  expect(graph.getChildren(first)[0].prototypeRules[0].actions[0].target).toBe(second)
  expect(button.prototypeClick).toBe(b.id)
  editor.undo.undo()
  expect(graph.getNode(first)).toBeUndefined()
  editor.undo.redo()
  expect(graph.getChildren(first)[0].prototypeClick).toBe(second)
  expect(graph.getChildren(first)[0].prototypeRules[0].actions[0].target).toBe(second)
  editor.dispose()
})
