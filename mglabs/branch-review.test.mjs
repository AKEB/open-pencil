import { test, expect } from 'bun:test'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

import { review, mergeReviewed } from './branch-review.mjs'
import { recordMerge, restoreMerge, inspectMerge } from './merge-history.mjs'
test('moving an offer keeps the other author’s price and rejects a stale destination', async () => {
  await initCodec()
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const left = graph.createNode('FRAME', page.id, { name: 'Draft' })
  const right = graph.createNode('FRAME', page.id, { name: 'Published' })
  const price = graph.createNode('TEXT', left.id, { text: '10' })
  const bytes = await exportFigFile(graph)
  const [base, main, branch] = await Promise.all(
    [1, 2, 3].map(() => parseFigFile(bytes.slice().buffer))
  )
  main.updateNode(price.id, { text: '12' })
  branch.insertChildAt(price.id, right.id, 0)
  branch.updateNode(price.id, { x: 15 })
  const pick = review(base, main, branch)
  expect(pick.conflicts).toEqual([])
  const fresh = await parseFigFile(
    (await mergeReviewed(await exportFigFile(main), pick)).slice().buffer
  )
  expect(fresh.getNode(price.id)).toMatchObject({ text: '12', parentId: right.id, x: 15 })
  expect(fresh.getChildren(left.id)).toHaveLength(0)
  main.createNode('TEXT', right.id, { text: 'sold' })
  expect(review(base, main, branch).conflicts.length).toBeGreaterThan(0)
  await expect(mergeReviewed(await exportFigFile(main), pick)).rejects.toThrow('Stale')
})
test('a reviewer keeps one author’s colour and another’s size, and must explicitly resolve a conflicting width or deletion', async () => {
  await initCodec()
  const graph = new SceneGraph()
  const card = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Order',
    width: 100,
    height: 50
  })
  const bytes = await exportFigFile(graph)
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => parseFigFile(bytes.slice().buffer)))
  b.updateNode(card.id, {
    width: 320,
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true, opacity: 1 }]
  })
  c.updateNode(card.id, { width: 360, height: 70 })
  const pending = review(a, b, c)
  expect(pending.conflicts).toEqual([{ id: card.id, field: 'width' }])
  expect(pending.changes).toEqual([{ id: card.id, field: 'height', value: 70 }])
  const accepted = review(a, b, c, { [card.id + '/width']: 'branch' })
  expect(accepted.conflicts).toHaveLength(0)
  expect(accepted.changes.map((item) => item.field)).toEqual(['width', 'height'])
  expect(b.getNode(card.id).width).toBe(320)
  const partial = review(a, b, c, { [card.id + '/width']: 'branch', [card.id + '/height']: 'main' })
  expect(partial.changes).toEqual([{ id: card.id, field: 'width', value: 360 }])
  expect(() => review(a, b, c, { [card.id + '/height']: 'typo' })).toThrow()
  b.deleteNode(card.id)
  expect(review(a, b, c).conflicts.some((x) => x.field === 'existence')).toBe(true)
})

test('a translator and a designer can merge a plain button label and size without losing either file', async () => {
  await initCodec()
  const graph = new SceneGraph()
  const { id } = graph.createNode('TEXT', graph.getPages()[0].id, {
    name: 'Buy',
    text: 'Order',
    width: 120
  })
  const bytes = await exportFigFile(graph)
  const [base, main, branch] = await Promise.all(
    [1, 2, 3].map(() => parseFigFile(bytes.slice().buffer))
  )
  main.updateNode(id, { width: 180 })
  branch.updateNode(id, { text: 'Оформить заказ' })
  const result = review(base, main, branch)
  expect(result.changes).toEqual([{ id, field: 'text', value: 'Оформить заказ' }])
  const merged = await mergeReviewed(await exportFigFile(main), result)
  const opened = await parseFigFile(merged.slice().buffer)
  expect(opened.getNode(id)).toMatchObject({ width: 180, text: 'Оформить заказ' })
  expect(main.getNode(id).text).toBe('Order')
  expect(branch.getNode(id).text).toBe('Оформить заказ')
  main.updateNode(id, { text: 'Checkout' })
  expect(review(base, main, branch).conflicts).toEqual([{ id, field: 'text' }])
  expect(() => review(base, main, branch, { [id + '/txet']: 'main' })).toThrow()
  main.updateNode(id, { styleRuns: [{ start: 0, length: 2, style: { fontSize: 18 } }] })
  expect(review(base, main, branch, { [id + '/text']: 'branch' }).conflicts).toEqual([
    { id, field: 'text', unsupported: true }
  ])
  main.deleteNode(id)
  expect(review(base, main, branch).conflicts.some((x) => x.field === 'existence')).toBe(true)
})

test('the price emphasis and translated amount travel together without reverting an independent resize', async () => {
  await initCodec()
  const design = new SceneGraph()
  const { id } = design.createNode('TEXT', design.getPages()[0].id, {
    text: 'Total 150',
    width: 230,
    height: 42,
    fontSize: 16
  })
  const read = async (graph) => parseFigFile((await exportFigFile(graph)).slice().buffer)
  const a = await read(design),
    b = await read(design),
    c = await read(design)
  b.updateNode(id, { width: 310 })
  c.updateNode(id, {
    text: 'Итого 180',
    styleRuns: [{ start: 6, length: 3, style: { fontSize: 28 } }]
  })
  const proposal = await read(c)
  const result = review(a, b, proposal)
  expect(result.conflicts).toEqual([])
  expect(result.changes.map((x) => x.field)).toEqual(['richText'])
  const reopened = await parseFigFile(
    (await mergeReviewed(await exportFigFile(b), result)).slice().buffer
  )
  expect(reopened.getNode(id)).toMatchObject({
    width: 310,
    text: 'Итого 180',
    styleRuns: proposal.getNode(id).styleRuns
  })
  b.updateNode(id, { text: 'Total 250' })
  expect(review(a, b, proposal).conflicts).toEqual([{ id, field: 'richText' }])
  expect(review(a, b, proposal, { [id + '/richText']: 'main' }).changes).toEqual([])
  const styleOnly = await read(design)
  styleOnly.updateNode(id, { styleRuns: [{ start: 6, length: 3, style: { fontSize: 30 } }] })
  expect(review(a, a, styleOnly).changes[0].field).toBe('richText')
})

test('merchandising can move an offer to the front while the other designer resizes its container', async () => {
  await initCodec()
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, { width: 200 })
  const items = ['Shoes', 'Shirts', 'Offer'].map(
    (name) => g.createNode('RECTANGLE', frame.id, { name }).id
  )
  const bytes = await exportFigFile(g)
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => parseFigFile(bytes.slice().buffer)))
  b.updateNode(frame.id, { width: 360 })
  c.insertChildAt(items[2], frame.id, 0)
  const result = review(a, b, c)
  expect(result.conflicts).toEqual([])
  const out = await mergeReviewed(await exportFigFile(b), result)
  const merged = await parseFigFile(out.slice().buffer)
  expect(merged.getChildren(frame.id).map((x) => x.name)).toEqual(['Offer', 'Shoes', 'Shirts'])
  expect(merged.getNode(frame.id).width).toBe(360)
  b.insertChildAt(items[1], frame.id, 0)
  expect(review(a, b, c).conflicts).toEqual([{ id: frame.id, field: 'childIds' }])
  expect(review(a, b, c, { [frame.id + '/childIds']: 'main' }).changes).toEqual([])
})

test('reviewers combine independent developer requirements, typography and marketing copy while retaining an unrelated plugin', async () => {
  await initCodec()
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const title = graph.createNode('TEXT', page.id, { text: 'Pay', fontSize: 14 })
  const bytes = await exportFigFile(graph)
  const [base, main, branch] = await Promise.all(
    [1, 2, 3].map(() => parseFigFile(bytes.slice().buffer))
  )
  const spec = (id, value) => ({ pluginId: 'mglabs-handoff', key: 'specification:' + id, value })
  const other = { pluginId: 'brand', key: 'locked', value: 'yes' }
  main.updateNode(title.id, { text: 'Checkout' })
  main.updateNode(main.rootId, { pluginData: [other, spec(page.id, 'Review before purchase')] })
  branch.updateNode(title.id, { fontSize: 28, fontWeight: 700 })
  branch.updateNode(branch.rootId, { pluginData: [spec(title.id, 'Only after validation')] })
  const changes = review(base, main, branch)
  expect(changes.conflicts).toEqual([])
  const result = await parseFigFile(
    (await mergeReviewed(await exportFigFile(main), changes)).slice().buffer
  )
  expect(result.getNode(title.id)).toMatchObject({
    text: 'Checkout',
    fontSize: 28,
    fontWeight: 700
  })
  expect(result.getNode(result.rootId).pluginData).toEqual(
    expect.arrayContaining([
      other,
      spec(page.id, 'Review before purchase'),
      spec(title.id, 'Only after validation')
    ])
  )
  main.updateNode(main.rootId, { pluginData: [spec(title.id, 'No validation')] })
  const conflict = review(base, main, branch)
  expect(conflict.conflicts).toEqual([{ id: main.rootId, field: 'specification:' + title.id }])
  const choose = review(base, main, branch, {
    [main.rootId + '/specification:' + title.id]: 'main'
  })
  expect(choose.conflicts).toHaveLength(0)
  expect(choose.changes.some((c) => c.field.startsWith('specification:'))).toBe(false)
})

test('two page owners resolve a common component, inspect the decision and restore the exact previous head', async () => {
  await initCodec()
  const source = new SceneGraph()
  const first = source.getPages()[0]
  const second = source.addPage('Invoice')
  const button = source.createNode('COMPONENT', first.id, {
    name: 'Pay',
    width: 80,
    componentKey: 'cta'
  })
  const base = await exportFigFile(source)
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => parseFigFile(base.slice().buffer)))
  b.updateNode(first.id, { name: 'Cart' })
  b.updateNode(button.id, { width: 120 })
  c.updateNode(second.id, { name: 'Paid' })
  c.updateNode(button.id, { width: 164 })
  const main = await exportFigFile(b)
  const branch = await exportFigFile(c)
  const choices = { [button.id + '/width']: 'branch' }
  expect(review(a, b, c).conflicts).toEqual([{ id: button.id, field: 'width' }])
  const result = review(a, b, c, choices)
  const merged = await mergeReviewed(main, result)
  const doc = await parseFigFile(merged.slice().buffer)
  expect(doc.getPages().map((p) => p.name)).toEqual(['Cart', 'Paid'])
  expect(doc.getNode(button.id).width).toBe(164)
  const dir = await mkdtemp(join(tmpdir(), 'branch-review-'))
  try {
    const file = join(dir, 'accepted.fig')
    const saved = join(dir, 'restored.fig')
    const submit = (latest) =>
      recordMerge(file, [base, main, branch], choices, result, merged, async () => [
        base,
        latest,
        branch
      ])
    await expect(submit(branch)).rejects.toThrow('Inputs changed')
    await expect(readFile(file)).rejects.toThrow()
    const attempts = await Promise.allSettled([submit(main), submit(main)])
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1)
    const report = await inspectMerge(file)
    expect(report.choices).toEqual(choices)
    expect(report.changes).toContainEqual({ id: second.id, field: 'name' })
    await restoreMerge(file, saved)
    expect((await readFile(saved)).equals(main)).toBe(true)
    await expect(restoreMerge(file, saved)).rejects.toThrow()
    await writeFile(file, branch)
    await expect(restoreMerge(file, join(dir, 'stale.fig'))).rejects.toThrow('changed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('178 | retrying an approved sale cannot overwrite the new price after reconnection', async () => {
  await initCodec()
  const source = new SceneGraph()
  const id = source.createNode('TEXT', source.getPages()[0].id, { text: '100' }).id
  const data = await exportFigFile(source)
  const [base, main, branch] = await Promise.all(
    [1, 2, 3].map(() => parseFigFile(data.slice().buffer))
  )
  branch.updateNode(id, { text: '90' })
  const selection = review(base, main, branch)
  main.updateNode(id, { text: '120' })
  await expect(mergeReviewed(await exportFigFile(main), selection)).rejects.toThrow('Stale')
  expect(main.getNode(id).text).toBe('120')
})
