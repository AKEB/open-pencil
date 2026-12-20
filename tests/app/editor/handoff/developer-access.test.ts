import { test, expect } from 'bun:test'

import { createEditor, resolveEditorProfile } from '@open-pencil/core'

test('revoking developer tools keeps the viewer on the same selection and prevents direct re-entry until restored', () => {
  const editor = createEditor()
  const rect = editor.graph.createNode('RECTANGLE', editor.state.currentPageId, { name: 'Cart' })
  editor.select([rect.id])
  editor.setReadOnly(true)
  editor.startInspect()
  expect(editor.state.canvasView.id).toBe('inspect')
  editor.setHostRestrictions({ inspectDisabled: true })
  expect(editor.state.canvasView.id).toBe('edit')
  editor.startInspect()
  expect(editor.state.canvasView.id).toBe('edit')
  expect([...editor.state.selectedIds]).toEqual([rect.id])
  expect(resolveEditorProfile(editor.state).edits).toBe(false)
  editor.setHostRestrictions({ inspectDisabled: false })
  editor.startInspect()
  expect(editor.state.canvasView.id).toBe('inspect')
  expect(resolveEditorProfile(editor.state).edits).toBe(false)
})
