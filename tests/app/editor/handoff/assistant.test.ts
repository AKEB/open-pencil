import { test, expect } from 'bun:test'

import * as v from 'valibot'

import { createEditor } from '@open-pencil/core'

import { collect, reconcile, revise, propose } from '@/app/editor/handoff/assistant'
test('board outline excludes private notes, unselected, linked and hidden copy and preserves a manual rewrite', () => {
  const { graph } = createEditor(),
    page = graph.getPages()[0].id
  const frame = graph.createNode('FRAME', page, {
    slide: { notes: 'private', skipped: false, transition: null }
  })
  const text = (value: string, visible = true) =>
    graph.createNode('TEXT', frame.id, { visible, text: value }).id
  const ids = [text('Delivery'), text('private', false), text('https://internal.example.com')]
  text('private')
  const draft = collect(graph, page, ids, 'slides')
  const question = propose(draft, 'slides', 'short')
  expect(question).not.toContain('private')
  expect(question).not.toContain('internal')
  expect(draft.length).toBe(1)
  const manual = revise(draft, '["Launch"]')
  expect(reconcile(revise(draft, '["Ship"]'), manual)).toEqual(manual)
  expect(() => revise(draft, '["https://other.com"]')).toThrow()
  expect(graph.getNode(ids[0])?.text).toBe('Delivery')
})
test('a workshop participant distributes edited card headlines without author names, URLs or hidden decisions', async () => {
  const { createSticky } = await import('@open-pencil/scene-graph/generated')
  const { unzipSync, strFromU8 } = await import('fflate')
  const { deck } = await import('@/app/editor/handoff/outline')
  const { graph } = createEditor(),
    page = graph.getPages()[0].id
  const ids = ['Approve', 'Ship', 'http://private.invalid', 'Private decision'].map(
    (text, i) =>
      createSticky(graph, page, { text, author: 'Confidential author' }, { visible: i !== 3 }).id
  )
  const cards = collect(graph, page, ids, 'slides')
  expect(cards.map((d) => d.before)).toEqual(['Approve', 'Ship'])
  cards[0].after = 'Approved with amendments'
  const xml = unzipSync(await deck(cards))
  expect(Object.keys(xml).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(
    2
  )
  const all = Object.values(xml)
    .map((data) => strFromU8(data))
    .join(' ')
  expect(all).toContain('Approved with amendments')
  expect(all).toContain('Ship')
  expect(all).not.toContain('Confidential author')
  expect(all).not.toContain('private.invalid')
  expect(all).not.toContain('Private decision')
})

test('a workshop organizer groups tagged cards, hands over editable branded slides and keeps presenter notes out of the public PPTX', async () => {
  const { deck, editableDeck, groupHeadlines } = await import('@/app/editor/handoff/outline')
  const { parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { slideRows } = await import('@open-pencil/scene-graph/slides')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { unzipSync, strFromU8 } = await import('fflate')
  await initCodec()
  const cards = ['#Web Buy', '#App Deliver', '#web Confirm'].map((after, i) => ({
    before: 'Private draft',
    id: String(i),
    after
  }))
  const grouped = groupHeadlines(cards)
  expect(grouped.map((d) => d.id)).toEqual(['0', '2', '1'])
  expect(cards[1].id).toBe('1')
  const options = { accent: '#ff0000', notes: ['Internal discussion', '', ''], fade: true }
  const out = await editableDeck(grouped, options)
  const g = await parseFigFile(out.slice().buffer)
  const slides = slideRows(g, g.getPages()[0].id).flat()
  expect(slides).toHaveLength(3)
  expect(slides[0].slide?.notes).toBe('Internal discussion')
  expect(g.getChildren(slides[1].id).some((n) => n.text === '#web Confirm')).toBe(true)
  expect(g.getChildren(slides[0].id).some((n) => n.fills[0]?.color.r === 1)).toBe(true)
  const xml = Object.values(unzipSync(await deck(grouped, options)))
    .map((d) => strFromU8(d))
    .join(' ')
  expect(xml).toContain('#web Confirm')
  expect(xml).not.toContain('Internal discussion')
  expect(xml).not.toContain('Private draft')
})

test('a facilitator can reuse the supplied dark brand across every slide without leaking the creative brief', async () => {
  const { deck, editableDeck } = await import('@/app/editor/handoff/outline')
  const { parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { slideRows } = await import('@open-pencil/scene-graph/slides')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { unzipSync, strFromU8 } = await import('fflate')
  await initCodec()
  const cards = ['Introduction', 'Next steps'].map((after, i) => ({
    id: String(i),
    after,
    before: 'Private draft'
  }))
  const brand = { background: '#102030', foreground: '#ffffff', accent: '#ffddaa', font: 'Arial' }
  const theme = JSON.stringify(brand)
  const g = await parseFigFile((await editableDeck(cards, { theme })).slice().buffer)
  for (const slide of slideRows(g, g.getPages()[0].id).flat()) {
    expect(slide.fills[0].color.r).toBeCloseTo(16 / 255)
    const headline = g.getChildren(slide.id).find((n) => n.name === 'Headline')
    expect(headline?.fontFamily).toBe('Arial')
    expect(headline?.fills[0].color.r).toBe(1)
  }
  const xml = Object.values(unzipSync(await deck(cards, { theme })))
    .map((d) => strFromU8(d))
    .join(' ')
    .toLowerCase()
  expect(xml).toContain('ffddaa')
  expect(xml).toContain('102030')
  expect(xml).not.toContain('private draft')
  for (const bad of [
    { foreground: '#102030' },
    { font: 'https://example.org' },
    { logo: 'https://example.org' }
  ]) {
    await expect(
      editableDeck(cards, { theme: JSON.stringify({ ...brand, ...bad }) })
    ).rejects.toThrow()
  }
})

test('tone suggestions use the reviewed headline, preserve the figures, and leave the original alone until approval', async () => {
  const { tonePrompt, readTone } = await import('@/app/editor/handoff/assistant')
  const cards = [
    { id: 'secret', before: 'Classified draft', after: 'Hey! Sales went up 20% in 2026' }
  ]
  const prompt = tonePrompt(cards, 'Formal')
  expect(prompt).not.toContain('Classified')
  expect(prompt).not.toContain('secret')
  expect(prompt).toContain('20%')
  expect(() => readTone(cards, '["Sales rose 21% in 2026"]')).toThrow()
  expect(() => readTone(cards, '["Sales rose 20 in 2026"]')).toThrow()
  expect(readTone(cards, '["Sales rose 20% in 2026"]')[0].after).toBe('Sales rose 20% in 2026')
  expect(cards[0].after).toStartWith('Hey!')
})

test('the presenter receives the selected slide direction and timing after reopening the deck', async () => {
  const { editableDeck } = await import('@/app/editor/handoff/outline')
  const { parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { slideRows } = await import('@open-pencil/scene-graph/slides')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  await initCodec()
  const cards = ['Review', 'Release'].map((after) => ({ id: after, before: after, after }))
  for (const entrance of ['SLIDE_FROM_RIGHT', 'SLIDE_FROM_BOTTOM', 'DISSOLVE'] as const) {
    const file = await editableDeck(cards, { entrance, seconds: 0.6 })
    const g = await parseFigFile(file.slice().buffer)
    const transition = slideRows(g, g.getPages()[0].id)[0][0].slide?.transition
    expect(transition?.style).toBe(entrance)
    expect(transition?.duration).toBeCloseTo(0.6)
  }
})

test('a copywriter picks a third slogan, corrects its price and can undo without disturbing confidential copy', async () => {
  const { alternatives, placeText, writingPrompt } =
    await import('@/app/editor/handoff/copywriting')
  const editor = createEditor()
  const page = editor.state.currentPageId
  const confidential = editor.graph.createNode('TEXT', page, { text: 'Secret deal', width: 600 })
  expect(writingPrompt('Sell tea')).not.toContain('Secret')
  const results = alternatives('["Green tea","Black tea","Tea for 2"]')
  for (const value of [
    '["Buy"]',
    '["Buy","Buy","Order"]',
    '["Buy","Tea","http://bad.test"]',
    '["Tea","Order","<img>"]'
  ])
    expect(() => alternatives(value)).toThrow()
  expect(() => placeText(editor, 'old page', results[2])).toThrow()
  expect(() => placeText(editor, page, 'https://private.example')).toThrow()
  expect(editor.graph.getChildren(page)).toHaveLength(1)
  const id = placeText(editor, page, results[2] + ' · 350 ₽')
  expect(editor.graph.getNode(id)?.x).toBeGreaterThanOrEqual(648)
  expect(editor.graph.getNode(id)?.text).toBe('Tea for 2 · 350 ₽')
  editor.undo.undo()
  expect(editor.graph.getChildren(page).map((node) => node.id)).toEqual([confidential.id])
  editor.undo.redo()
  expect(editor.graph.getNode(id)?.text).toBe('Tea for 2 · 350 ₽')
})

test('a facilitator selects overlapping nested groups once and gets ordered slides without private cards, authors or unrelated labels', async () => {
  const { createSticky } = await import('@open-pencil/scene-graph/generated')
  const { graph, state } = createEditor()
  const group = graph.createNode('GROUP', state.currentPageId)
  const card = (id: string, text: string) =>
    createSticky(graph, id, { text, author: 'Private author' })
  const first = card(group.id, 'Goods')
  const nested = graph.createNode('FRAME', group.id)
  const second = card(nested.id, 'Checkout')
  graph.createNode('TEXT', nested.id, { text: 'Private memo' })
  card(graph.createNode('GROUP', nested.id, { visible: false }).id, 'Internal only')
  card(graph.createNode('FRAME', group.id, { locked: true }).id, 'Locked')
  card(state.currentPageId, 'Outside')
  const cards = collect(graph, state.currentPageId, [group.id, nested.id, first.id], 'slides')
  expect(cards.map((c) => c.id)).toEqual([first.id, second.id])
  expect(cards.map((c) => c.before)).toEqual(['Goods', 'Checkout'])
  const { editableDeck } = await import('@/app/editor/handoff/outline')
  const { parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  await initCodec()
  const reopened = await parseFigFile((await editableDeck(cards)).slice().buffer)
  expect([...reopened.getAllNodes()].filter((n) => n.type === 'TEXT').map((n) => n.text)).toEqual([
    'Goods',
    '1 / 2',
    'Checkout',
    '2 / 2'
  ])
})

test('the revised checkout keeps the emphasized price. Ambiguous formatting is skipped and undo restores the old range', async () => {
  const { applyReviewed } = await import('@/app/editor/handoff/assistant')
  const editor = createEditor()
  const { graph, state } = editor
  const price = graph.createNode('TEXT', state.currentPageId, {
    text: 'Pay 120 ₽',
    styleRuns: [{ start: 4, length: 5, style: { fontWeight: 700 } }]
  })
  const ids = [price.id]
  editor.select(ids)
  const draft = collect(graph, state.currentPageId, ids, 'copy')
  expect(applyReviewed(editor, revise(draft, '["Pay 120 ₽ or 120 ₽"]'), 'copy')).toEqual({
    changed: 0,
    skipped: 1
  })
  expect(applyReviewed(editor, revise(draft, '["Оплатить 120 ₽"]'), 'copy')).toEqual({
    changed: 1,
    skipped: 0
  })
  expect(price.styleRuns).toEqual([{ start: 9, length: 5, style: { fontWeight: 700 } }])
  editor.undo.undo()
  expect(price.text).toBe('Pay 120 ₽')
  expect(price.styleRuns[0].start).toBe(4)
})
test('a reviewer accepts one suggestion while a team member edits a different headline and a third change is rejected', async () => {
  const { applyReviewed } = await import('@/app/editor/handoff/assistant')
  const editor = createEditor()
  const page = editor.state.currentPageId
  const ids = ['Total', 'Date', 'Pay'].map(
    (text) => editor.graph.createNode('TEXT', page, { text }).id
  )
  editor.select(ids)
  const draft = revise(collect(editor.graph, page, ids, 'copy'), '["Amount","Due","Submit"]')
  editor.updateNodeWithUndo(ids[1], { text: 'Shipping date' })
  draft[2].after = draft[2].before
  expect(applyReviewed(editor, draft, 'copy')).toEqual({ changed: 1, skipped: 1 })
  const labels = () => ids.map((id) => editor.graph.getNode(id)?.text)
  expect(labels()).toEqual(['Amount', 'Shipping date', 'Pay'])
  editor.undo.undo()
  expect(labels()).toEqual(['Total', 'Shipping date', 'Pay'])
  editor.select([ids[2]])
  expect(applyReviewed(editor, draft, 'copy').changed).toBe(0)
})

test('a deck rewrite keeps notes out of the request and catches unit and product changes', async () => {
  const { readTone } = await import('@/app/editor/handoff/assistant')
  const { graph, state } = createEditor()
  const slide = graph.createNode('SLIDE', state.currentPageId)
  const copy = 'Plan for MGLabs 30 kg'
  graph.createNode('TEXT', slide.id, { text: copy })
  graph.createNode('TEXT', slide.id, { text: 'Confidential', visible: false })
  const cards = collect(graph, state.currentPageId, [slide.id], 'copy')
  expect(cards.map((d) => d.before)).toEqual([copy])
  expect(() => readTone(cards, '["MGLabs needs 30 lb"]')).toThrow()
  expect(() => readTone(cards, '["Other needs 30 kg"]')).toThrow()
  expect(readTone(cards, '["MGLabs needs 30 kg"]')[0].after).toBe('MGLabs needs 30 kg')
})

test('marketing revises a 24-slide deck in batches, preserves protected names, units and private notes, accepts only two edits and undoes the pair', async () => {
  const { reviewDeckTone, applyReviewed } = await import('@/app/editor/handoff/assistant')
  const editor = createEditor()
  const { graph, state } = editor
  const deck = graph.createNode('SLIDE_GRID', state.currentPageId)
  const nodes = []
  for (let i = 0; i < 25; i++) {
    const slide = graph.createNode('SLIDE', deck.id, {
      slide: { notes: 'Confidential warranty', skipped: i === 24, transition: null }
    })
    nodes.push(
      graph.createNode('TEXT', slide.id, {
        text: i === 24 ? 'Unannounced offer' : `Запуск Северная звезда, ${i + 1} м² за 1 500 ₽`
      })
    )
  }
  editor.select([deck.id])
  const original = collect(graph, state.currentPageId, [deck.id], 'copy')
  expect(original.length).toBe(24)
  const terms = 'Северная звезда\nSecret Codename'
  const prompts: string[] = []
  const rewrite = async (prompt: string) => {
    prompts.push(prompt)
    const inputs = v.parse(
      v.pipe(v.string(), v.parseJson(), v.array(v.string())),
      prompt.split('\n').at(-1)
    )
    return JSON.stringify(inputs.map((x) => x.replace('Запуск', 'Старт')))
  }
  for (const [before, after] of [
    ['Северная звезда', 'Зимняя звезда'],
    ['м²', 'м³'],
    ['500 ₽', '500 €']
  ]) {
    await expect(
      reviewDeckTone(original, 'concise neutral', terms, async (prompt) =>
        (await rewrite(prompt)).replace(before, after)
      )
    ).rejects.toThrow()
  }
  prompts.length = 0
  const result = await reviewDeckTone(original, 'concise neutral', terms, rewrite)
  expect(prompts).toHaveLength(2)
  expect(prompts.join(' ')).not.toMatch(/Confidential|Secret Codename|Unannounced/)
  const approved = result.filter((_, i) => i === 0 || i === 23)
  expect(applyReviewed(editor, approved, 'copy')).toEqual({ changed: 2, skipped: 0 })
  expect(nodes[0].text).toContain('Старт')
  expect(nodes[23].text).toContain('Старт')
  expect(nodes[1].text).toContain('Запуск')
  expect(graph.getNode(nodes[0].parentId ?? '')?.slide?.notes).toBe('Confidential warranty')
  editor.undo.undo()
  expect(nodes[0].text).toContain('Запуск')
  expect(nodes[23].text).toContain('Запуск')
})

test('editor translates a mixed language slide, preserves both prices and resolves a third occurrence explicitly', async () => {
  const { applyReviewed, styleChoices } = await import('@/app/editor/handoff/assistant')
  const editor = createEditor(),
    page = editor.state.currentPageId
  const slide = editor.graph.createNode('SLIDE', page)
  const original = 'Pay 20 / 20 ₽'
  const title = editor.graph.createNode('TEXT', slide.id, {
    text: original,
    styleRuns: [
      { start: 4, length: 2, style: { fontWeight: 700 } },
      { start: 9, length: 2, style: { fontWeight: 300 } }
    ]
  })
  editor.select([slide.id])
  const draft = collect(editor.graph, page, [slide.id], 'copy')
  const updated = revise(draft, '["Цена 20 и 20 ₽"]')
  expect(applyReviewed(editor, updated, 'copy').changed).toBe(1)
  expect(title.styleRuns.map((r) => [r.start, r.style.fontWeight])).toEqual([
    [5, 700],
    [10, 300]
  ])
  editor.undo.undo()
  expect(title.text).toBe(original)
  const ambiguous = revise(draft, '["20 / 20 / 20"]')
  expect(styleChoices(title, ambiguous[0])).toHaveLength(2)
  expect(applyReviewed(editor, ambiguous, 'copy').skipped).toBe(1)
  ambiguous[0].choices = { 4: 5, 9: 10 }
  expect(applyReviewed(editor, ambiguous, 'copy').changed).toBe(1)
  editor.undo.undo()
  expect(title.text).toBe(original)
})
