import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { expectDefined } from '@open-pencil/test-support/assert'

test('a reviewer can undo one stamp, a developer can paste a literal snippet, and the team sees both on reopening the board', async () => {
  await initCodec()
  const editor = createEditor()
  editor.setDocumentKind('board')
  const page = editor.state.currentPageId
  const note = editor.createStickyNote(page, { x: 200, y: 200 })
  const stamp = expectDefined(editor.addBoardItem(note.id, { kind: 'stamp', text: '✓' }))
  editor.undo.undo()
  expect(editor.graph.getNode(stamp.id)).toBeUndefined()
  expect(editor.graph.getNode(note.id)).toBeDefined()
  editor.undo.redo()
  const text = 'const title = "</script>"\n  return title'
  const code = expectDefined(editor.addBoardItem(note.id, { kind: 'code', text, language: 'JS' }))
  expect(code.text).toBe(text)
  editor.updateNodeWithUndo(code.id, { text: text + ' + "!"' })
  editor.undo.undo()
  expect(editor.graph.getNode(code.id)?.text).toBe(text)
  editor.setBoardPalette(['#010203', '#abc123'])
  const saved = await exportFigFile(editor.graph)
  const reopened = await parseFigFile(saved.slice().buffer)
  const root = reopened.getPages()[0]
  const layers = reopened.getChildren(root.id)
  expect(layers.some((layer) => layer.type === 'TEXT' && layer.text === text)).toBe(true)
  expect(layers.some((layer) => layer.type === 'TEXT' && layer.text === '✓')).toBe(true)
  expect(
    reopened.getNode(reopened.rootId)?.pluginData.find((p) => p.key === 'palette')?.value
  ).toBe('#010203,#abc123')
})
test('invalid snippets or palettes and edits to a locked note leave the board alone', () => {
  const editor = createEditor()
  editor.setDocumentKind('board')
  const note = editor.createStickyNote(editor.state.currentPageId, { x: 10, y: 10 })
  const before = editor.graph.getChildren(editor.state.currentPageId).length
  for (const text of ['', '   ', 'x'.repeat(8193)])
    expect(editor.addBoardItem(note.id, { kind: 'code', text, language: 'JS' })).toBeNull()
  for (const colors of [
    ['broken'],
    ['#00ccff', '#00CCFF'],
    Array.from({ length: 14 }, () => '#010203')
  ])
    expect(editor.setBoardPalette(colors)).toBe(false)
  editor.updateNodeWithUndo(note.id, { locked: true })
  expect(editor.addBoardItem(note.id, { kind: 'stamp', text: '✓' })).toBeNull()
  expect(editor.graph.getChildren(editor.state.currentPageId)).toHaveLength(before)
})

test('a facilitator deletes a quoted row, undoes and hands over all twenty rows including line breaks and literal formulas', async () => {
  await initCodec()
  const editor = createEditor()
  editor.state.documentKind = 'board'
  const input = Array.from({ length: 20 }, (_, i) => i + ',"Say ""yes""\nagain",=2+3').join('\r\n')
  const table = expectDefined(await editor.pasteText(input, 100, 100))
  const row = editor.graph.getChildren(table)[8]
  const ids = editor.graph.getChildren(row.id).map((n) => n.id)
  editor.select([row.id])
  editor.deleteSelected()
  expect(editor.graph.getChildren(table)).toHaveLength(19)
  editor.undo.undo()
  expect(editor.graph.getChildren(table)[8].id).toBe(row.id)
  expect(editor.graph.getChildren(row.id).map((n) => n.id)).toEqual(ids)
  const saved = await exportFigFile(editor.graph)
  const reopened = await parseFigFile(saved.slice().buffer)
  const root = expectDefined(
    reopened.getChildren(reopened.getPages()[0].id).find((n) => n.name === 'Table')
  )
  const rows = reopened.getChildren(root.id)
  expect(rows).toHaveLength(20)
  for (const [i, item] of rows.entries())
    expect(reopened.getChildren(item.id).map((n) => n.text)).toEqual([
      String(i),
      'Say "yes"\nagain',
      '=2+3'
    ])
})

test('a reviewer changes the highlighting without losing pasted tabs, overwriting a concurrent edit or executing a sample', async () => {
  await initCodec()
  const editor = createEditor()
  editor.setDocumentKind('board')
  const note = editor.createStickyNote(editor.state.currentPageId, { x: 0, y: 0 })
  const text = 'def amount():\n\treturn "</script>"  '
  const original = { text, language: 'Text' }
  const code = expectDefined(editor.addBoardItem(note.id, { kind: 'code', ...original }))
  expect(code.styleRuns).toEqual([])
  expect(editor.reviseBoardCode(code.id, original, text, 'Python')).toBe(true)
  const current = () => expectDefined(editor.graph.getNode(code.id))
  expect(current().styleRuns.map((r) => text.slice(r.start, r.start + r.length))).toEqual([
    'def',
    'return',
    '"</script>"'
  ])
  expect(editor.reviseBoardCode(code.id, original, 'discard me', 'JS')).toBe(false)
  expect(current().text).toBe(text)
  editor.undo.undo()
  expect(current().styleRuns).toEqual([])
  editor.undo.redo()
  const reopened = await parseFigFile((await exportFigFile(editor.graph)).slice().buffer)
  const sample = expectDefined(
    reopened.getChildren(reopened.getPages()[0].id).find((n) => n.name === 'Code · Python')
  )
  expect(sample.text).toBe(text)
  expect(sample.pluginData.some((p) => p.key === 'code' && p.value === 'Python')).toBe(true)
  expect(sample.styleRuns.length).toBeGreaterThan(0)
})
