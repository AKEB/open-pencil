import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { insertOrder, parseOrder } from '@/app/editor/handoff/order-form'
test('an approved order template becomes editable layers and undoes as one action', () => {
  const editor = createEditor()
  const plan = { title: 'Checkout', fields: ['SKU', 'Count'], button: 'Pay' }
  const root = insertOrder(editor, plan)
  const children = editor.graph.getChildren(root)
  expect(children.map((n) => n.name)).toEqual(['Heading', 'Field 1', 'Field 2', 'Submit'])
  expect(editor.graph.getChildren(children[3].id)[0].text).toBe('Pay')
  editor.undo.undo()
  expect(editor.graph.getNode(root)).toBeFalsy()
  editor.undo.redo()
  expect(editor.graph.getChildren(root)).toHaveLength(4)
  expect(() => parseOrder({ ...plan, script: 'invalid' })).toThrow()
  expect(() => parseOrder({ ...plan, fields: ['Item', 'Item'] })).toThrow()
})

test('a mobile order becomes two linked editable screens with empty fields, one undo and redo', async () => {
  const { formRegions } = await import('@/app/editor/handoff/fields')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { parseFigFile, exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { expectDefined } = await import('@open-pencil/test-support/assert')
  await initCodec()
  const editor = createEditor()
  const plan = { title: 'Shop', fields: ['SKU', 'Quantity'], button: 'Continue' }
  const id = insertOrder(editor, plan, { review: 'Check order', back: 'Edit' })
  const graph = editor.graph
  const first = expectDefined(graph.getNode(id))
  const second = expectDefined(
    graph.getChildren(editor.state.currentPageId).find((n) => n.name === 'Check order')
  )
  expect(first.prototypeStart).toBe('Shop')
  expect(formRegions(graph, first).map((b) => b.slot)).toEqual([1, 2])
  expect(formRegions(graph, second).map((b) => b.slot)).toEqual([1, 2])
  expect(graph.getChildren(first.id).at(-1)?.prototypeClick).toBe(second.id)
  expect(graph.getChildren(second.id).at(-1)?.prototypeClick).toBe(id)
  editor.undo.undo()
  expect(graph.getNode(id)).toBeFalsy()
  expect(graph.getNode(second.id)).toBeFalsy()
  editor.undo.redo()
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  expect(formRegions(copy, expectDefined(copy.getNode(second.id)))).toHaveLength(2)
  expect(copy.getChildren(id).at(-1)?.prototypeClick).toBe(second.id)
})

test('an approved three-step booking becomes linked editable frames with one undo', () => {
  const editor = createEditor()
  const input = {
    title: 'Hotel',
    fields: ['Guest'],
    button: 'Continue',
    confirmation: { title: 'Review booking', button: 'Confirm', receipt: 'Reservation accepted' }
  }
  const id = insertOrder(editor, input, { review: 'Review', back: 'Edit' })
  const frames = () => editor.graph.getChildren(editor.state.currentPageId)
  const [start, review, done] = frames()
  expect(start.id).toBe(id)
  expect(review.name).toBe('Review booking')
  expect(done.name).toBe('Reservation accepted')
  expect(editor.graph.getChildren(review.id).map((n) => n.prototypeClick)).toEqual(
    expect.arrayContaining([id, done.id])
  )
  editor.undo.undo()
  expect(frames()).toHaveLength(0)
  editor.undo.redo()
  expect(frames().map((n) => n.name)).toEqual(['Hotel', 'Review booking', 'Reservation accepted'])
})

test('a designer edits the generated submit component, title and destination independently before handing the file back', async () => {
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { parseFigFile, exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { expectDefined } = await import('@open-pencil/test-support/assert')
  await initCodec()
  const editor = createEditor()
  const page = editor.state.currentPageId
  const destination = editor.createShape('FRAME', 900, 0, 360, 400, page, 'Alternate')
  const id = insertOrder(
    editor,
    { title: 'Workshop', fields: ['Team'], button: 'Join' },
    { review: 'Review', back: 'Back' },
    {},
    true
  )
  const children = editor.graph.getChildren(id)
  const title = expectDefined(children.find((n) => n.name === 'Heading'))
  const submit = expectDefined(children.find((n) => n.name === 'Submit'))
  expect(submit.type).toBe('COMPONENT')
  const previous = submit.prototypeClick
  editor.updateNodeWithUndo(title.id, { text: 'Webinar' })
  editor.updateNodeWithUndo(submit.id, { cornerRadius: 16 })
  editor.updateNodeWithUndo(submit.id, { prototypeClick: destination })
  editor.undo.undo()
  expect(editor.graph.getNode(submit.id)?.prototypeClick).toBe(previous)
  expect(editor.graph.getNode(submit.id)?.cornerRadius).toBe(16)
  editor.undo.redo()
  const graph = await parseFigFile((await exportFigFile(editor.graph)).slice().buffer)
  expect(graph.getNode(title.id)?.text).toBe('Webinar')
  expect(graph.getNode(submit.id)?.type).toBe('COMPONENT')
  expect(graph.getNode(submit.id)?.cornerRadius).toBe(16)
  expect(graph.getNode(submit.id)?.prototypeClick).toBe(destination)
})
