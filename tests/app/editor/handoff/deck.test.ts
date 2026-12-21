import { test, expect } from 'bun:test'

import { createDocumentGraph } from '@open-pencil/core'
import { slideRows, createSlide } from '@open-pencil/scene-graph/slides'
import { expectDefined } from '@open-pencil/test-support/assert'

import { audience, changeNotes } from '@/app/editor/handoff/deck'

test('a confidential skipped slide and a hidden row never enter the audience list, including on return', () => {
  const graph = createDocumentGraph('slides', 'light')
  const page = graph.getPages()[0].id
  const first = slideRows(graph, page)[0][0]
  const row = expectDefined(first.parentId)
  const next = createSlide(graph, row)
  graph.updateNode(first.id, { slide: { skipped: true, notes: 'private', transition: null } })
  expect(audience(graph, page)).toEqual([next.id])
  graph.updateNode(row, { visible: false })
  expect(audience(graph, page)).toEqual([])
})
test('a stale note editor cannot overwrite a co-presenter or undo an independent change to visibility', () => {
  const graph = createDocumentGraph('slides', 'light')
  const slide = slideRows(graph, graph.getPages()[0].id)[0][0]
  graph.updateNode(slide.id, { slide: { skipped: true, notes: 'Start at 4', transition: null } })
  expect(() => changeNotes(slide, 'Start at 3', 'Welcome')).toThrow()
  expect(changeNotes(slide, 'Start at 4', 'Welcome')).toMatchObject({
    notes: 'Welcome',
    skipped: true
  })
  graph.updateNode(slide.id, { locked: true })
  expect(() => changeNotes(slide, 'Start at 4', 'Override')).toThrow()
})

test('a presenter takes only visible slide images offline, never publishes a half-updated deck', async () => {
  const { offlineDeck } = await import('@/app/editor/handoff/deck')
  const ids = ['public', 'public2']
  let valid = true
  const png = 'data:image/png;base64,AA=='
  const file = await offlineDeck(
    ids,
    async () => png,
    () => valid
  )
  expect(file.match(/data:image\/png/g)).toHaveLength(2)
  expect(file).not.toContain('public2')
  await expect(
    offlineDeck(
      ids,
      async () => {
        valid = false
        return png
      },
      () => valid
    )
  ).rejects.toThrow()
  await expect(
    offlineDeck(
      ids,
      async () => 'https://external.invalid',
      () => true
    )
  ).rejects.toThrow()
})

test('a presenter must decide when wording conflicts and cannot silently truncate an overlong merge', async () => {
  const { mergeNotes } = await import('@/app/editor/handoff/deck')
  expect(mergeNotes('At 3', 'At 4', 'At 5')).toBeNull()
  expect(mergeNotes('At 3', 'At 4', 'At 4')).toBe('At 4')
  expect(mergeNotes('a\nb', 'x\na\nb', 'a\nb\ny')).toBe('x\na\nb\ny')
  expect(mergeNotes('a\nb', 'x'.repeat(1400) + '\nb', 'a\n' + 'y'.repeat(1400))).toBeNull()
})

test('an offline deck includes only the chosen audience demo, isolates it and keeps slide navigation separate', async () => {
  const { offlineDeck } = await import('@/app/editor/handoff/deck')
  const demos = new Map([
    ['a', '<button onclick="next()">Pay</button>'],
    ['hidden', 'Internal pricing']
  ])
  const html = await offlineDeck(
    ['a', 'b'],
    async () => 'data:image/png;base64,AAAA',
    () => true,
    false,
    demos
  )
  expect(html).toContain('id="flow-0"')
  expect(html).toContain('sandbox="allow-scripts"')
  expect(html).toContain('&lt;button')
  expect(html).not.toContain('allow-same-origin')
  expect(html).not.toContain('Internal pricing')
})
