import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { arrangeStickies, briefPrompt, readBrief } from '@/app/editor/handoff/facilitator'
test('a facilitator groups reviewed headlines, drafts speaker notes, and never overwrites private edits or sends originals', () => {
  const cards = ['Receipt', 'Sign in', 'Payment'].map((after, i) => ({
    before: 'Confidential draft',
    after,
    id: String(i)
  }))
  const prompt = briefPrompt(cards, 'Write in English')
  expect(prompt).toContain('Receipt')
  expect(prompt).not.toContain('Confidential')
  const result = {
    summary: 'Two checkout items',
    slides: [
      { topic: 'Order', note: 'Explain receipt' },
      { topic: 'Account', note: 'Use SSO' },
      { topic: 'Order', note: 'Show price' }
    ]
  }
  const brief = readBrief(cards, JSON.stringify(result), { '0': 'Handwritten' })
  expect(brief.notes).toEqual({ '0': 'Handwritten', '1': 'Use SSO', '2': 'Show price' })
  expect(brief.order).toEqual(['0', '2', '1'])
  expect(brief.summary).toBe('Two checkout items')
  expect(() =>
    readBrief(cards, JSON.stringify({ ...result, slides: result.slides.slice(1) }), {})
  ).toThrow()
  expect(() =>
    readBrief(cards, JSON.stringify({ ...result, summary: 'https://example.org' }), {})
  ).toThrow()
  expect(() => readBrief(cards, JSON.stringify({ ...result, command: 'publish' }), {})).toThrow()
})

test('rotated cards in one nested frame keep their tilt, stay clear of each other and undo together', () => {
  const editor = createEditor()
  const { graph, state } = editor
  const parent = graph.createNode('FRAME', state.currentPageId, {
    x: 330,
    y: 200,
    clipsContent: false
  })
  const cards = [90, -90].map((rotation, i) =>
    graph.createNode('STICKY', parent.id, { rotation, x: 10 + i * 25, width: 200, height: 80 })
  )
  const groups = [{ label: 'Offers', ids: cards.map((n) => n.id) }]
  arrangeStickies(editor, groups)
  expect(cards[1].y - cards[0].y).toBeCloseTo(224)
  expect(cards.map((n) => n.rotation)).toEqual([90, -90])
  editor.undo.undo()
  expect(cards.map((n) => n.x)).toEqual([10, 35])
  graph.updateNode(parent.id, { locked: true })
  expect(() => arrangeStickies(editor, groups)).toThrow()
})
test('the facilitator can separate themes on a busy board without moving bystanders, then undo the whole arrangement', () => {
  const editor = createEditor()
  const page = editor.state.currentPageId
  const g = editor.graph
  const bystander = g.createNode('FRAME', page, { x: 500, width: 500 })
  const items = ['Pay', 'Login', 'Refund'].map((name, i) =>
    g.createNode('STICKY', page, { name, x: i * 80, y: 10, width: 110 + i * 20, height: 120 })
  )
  const cards = items.map(({ name, id }) => ({ before: name, after: name, id }))
  const { groups } = readBrief(
    cards,
    JSON.stringify({
      summary: 'Workshop',
      slides: ['Money', 'Account', 'money'].map((topic) => ({ topic, note: 'Check' }))
    }),
    {}
  )
  const [pay, login, refund] = items.map((n) => n.id)
  expect(groups.map((t) => t.label)).toEqual(['Money', 'Account'])
  expect(g.getNode(pay)?.x).toBe(0)
  g.updateNode(refund, { locked: true })
  expect(() => arrangeStickies(editor, groups)).toThrow()
  expect(g.getNode(pay)?.x).toBe(0)
  g.updateNode(refund, { locked: false })
  arrangeStickies(editor, groups)
  const left = g.getNode(pay)?.x ?? Number.NaN
  expect(left).toBeGreaterThan(1000)
  expect(g.getNode(refund)?.x).toBe(left)
  expect(g.getNode(refund)?.y).toBeGreaterThan(130)
  expect(g.getNode(login)?.x).toBeGreaterThan(left + 150)
  expect(g.getNode(bystander.id)?.x).toBe(500)
  editor.undo.undo()
  expect(items.map((n) => g.getNode(n.id)?.x)).toEqual([0, 80, 160])
  editor.undo.redo()
  expect(g.getNode(pay)?.x).toBe(left)
})
