import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { slideRows } from '@open-pencil/scene-graph/slides'
import { expectDefined } from '@open-pencil/test-support/assert'

import { editableDeck } from '@/app/editor/handoff/outline'
import { updateMasters } from '@/app/editor/handoff/slide-master'

test('a presenter changes the cover and content master after reopening, retaining the edited titles, notes and locked slide', async () => {
  await initCodec()
  const theme = {
    background: '#102030',
    foreground: '#ffffff',
    accent: '#ffddaa',
    font: 'Arial',
    layout: 'cover',
    size: 56
  }
  const cards = ['Introduction', 'A long paragraph '.repeat(14), 'Do not change'].map(
    (after, i) => ({ before: after, after, id: String(i) })
  )
  const bytes = await editableDeck(cards, { theme: JSON.stringify(theme), notes: ['Private memo'] })
  const graph = await parseFigFile(bytes.slice().buffer)
  const editor = createEditor({ graph })
  const slides = slideRows(graph, editor.state.currentPageId).flat()
  const headline = (i: number) =>
    expectDefined(graph.getChildren(slides[i].id).find((n) => n.name === 'Headline'))
  expect(headline(0).textAlignHorizontal).toBe('CENTER')
  expect(headline(1).textAlignHorizontal).toBe('LEFT')
  expect(headline(1).fontSize).toBeLessThan(56)
  graph.updateNode(headline(0).id, { text: 'Changed by presenter' })
  graph.updateNode(slides[2].id, { locked: true })
  const next = { ...theme, layout: 'left', font: 'Inter', size: 42 }
  expect(() =>
    updateMasters(editor, JSON.stringify({ ...next, foreground: theme.background }))
  ).toThrow()
  expect(updateMasters(editor, JSON.stringify(next))).toBe(2)
  expect(headline(0).text).toBe('Changed by presenter')
  expect(headline(0).fontFamily).toBe('Inter')
  expect(headline(0).textAlignHorizontal).toBe('LEFT')
  expect(headline(2).fontFamily).toBe('Arial')
  const saved = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const cover = slideRows(saved, saved.getPages()[0].id)[0][0]
  expect(cover.slide?.notes).toBe('Private memo')
  expect(saved.getChildren(cover.id).some((n) => n.text === 'Changed by presenter')).toBe(true)
  editor.undo.undo()
  expect(headline(0).fontFamily).toBe('Arial')
  expect(headline(0).text).toBe('Changed by presenter')
})

test('long branded headlines fit their own resized placeholders. A title that cannot fit cancels the whole master update', async () => {
  await initCodec()
  const titles = ['Launch', 'Широкое название продукта '.repeat(6)]
  const cards = titles.map((after, i) => ({ before: after, after, id: String(i) }))
  const theme = JSON.stringify({
    background: '#102030',
    foreground: '#ffffff',
    accent: '#ffeeaa',
    font: 'Arial',
    layout: 'cover',
    size: 64
  })
  const graph = await parseFigFile((await editableDeck(cards, { theme })).slice().buffer)
  const editor = createEditor({ graph })
  const [cover, body] = slideRows(graph, editor.state.currentPageId)
    .flat()
    .map((slide) => expectDefined(graph.getChildren(slide.id).find((n) => n.name === 'Headline')))
  const size = body.fontSize
  graph.updateNode(body.id, { width: 540, height: 320 })
  expect(updateMasters(editor, theme)).toBe(2)
  expect(body.fontSize).toBeLessThan(size)
  expect(body.lineHeight?.unit).toBe('PIXELS')
  graph.updateNode(body.id, { text: 'W'.repeat(140) })
  expect(() => updateMasters(editor, theme.replace('Arial', 'Inter'))).toThrow()
  expect(cover.fontFamily).toBe('Arial')
})
