import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { addCard, cardSource } from '@/app/editor/handoff/cards'
import { acceptSpec } from '@/app/editor/handoff/specification'
test('a lead posts approved checkout criteria beside the design, undoes once, reopens and can identify an obsolete copy', async () => {
  await initCodec()
  const editor = createEditor(),
    g = editor.graph
  const target = g.createNode('FRAME', g.getPages()[0].id, { name: 'Checkout', width: 400 })
  const approved = await acceptSpec(
    g,
    target,
    '# Acceptance\n- [x] Tax included\n- [ ] Issue receipt',
    'STORE-1'
  )
  editor.writeHandoff([approved])
  const id = addCard(editor, target.id)
  expect(g.getChildren(id).map((n) => n.text)).toEqual([
    'STORE-1 · Checkout',
    'Acceptance',
    '☑ Tax included',
    '☐ Issue receipt'
  ])
  expect(cardSource(g, id)?.outdated).toBe(false)
  editor.undo.undo()
  expect(g.getNode(id)).toBeFalsy()
  expect(g.getNode(target.id)).toBeTruthy()
  editor.undo.redo()
  editor.writeHandoff([await acceptSpec(g, target, 'Collect signature', 'STORE-1')])
  expect(cardSource(g, id)?.outdated).toBe(true)
  const reopened = await parseFigFile((await exportFigFile(g)).slice().buffer)
  expect(cardSource(reopened, id)).toMatchObject({ outdated: true, layer: target.id })
  expect(reopened.getChildren(id)[2].text).toBe('☑ Tax included')
})
