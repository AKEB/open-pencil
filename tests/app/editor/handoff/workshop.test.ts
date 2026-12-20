import { expect, test } from 'bun:test'

import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { stickySublayers } from '@open-pencil/scene-graph/generated'

import { workshopFile, parseWorkshop } from '@/app/editor/handoff/workshop'
const brief = {
  title: 'Release',
  columns: [
    { title: 'Today', cards: ['Approve', 'Fix'] },
    { title: 'Next', cards: ['Deploy'] }
  ],
  links: [
    [1, 3],
    [2, 3]
  ]
}
test('a lead can share a branching launch board, reopen it and move editable stickies with bound connectors', async () => {
  await initCodec()
  const bytes = await workshopFile(JSON.stringify(brief), ['#feeebb', '#cceeff'])
  const g = await parseFigFile(bytes.slice().buffer)
  expect(g.documentKind).toBe('board')
  const nodes = g.getChildren(g.getPages()[0].id)
  const cards = nodes.filter((n) => n.type === 'STICKY')
  expect(cards.map((n) => stickySublayers(g, n)?.body?.text)).toEqual(['Approve', 'Fix', 'Deploy'])
  expect(cards[2].fills[0].color.b).toBeCloseTo(1)
  const wires = nodes.filter((n) => n.type === 'CONNECTOR')
  expect(wires).toHaveLength(2)
  for (const wire of wires) expect(JSON.stringify(wire.connectorEnd)).toContain(cards[2].id)
})
test('a facilitator cannot publish a broken link, repeated arrow, remote action or more than 48 cards', () => {
  for (const change of [
    { links: [[1, 4]] },
    { links: [[2, 2]] },
    {
      links: [
        [1, 2],
        [1, 2]
      ]
    },
    { script: 'send()' },
    { columns: [{ title: 'Big', cards: Array.from({ length: 49 }, () => 'Next') }] }
  ])
    expect(() => parseWorkshop(JSON.stringify({ ...brief, ...change }))).toThrow()
})

test('a process owner reuses a team palette and changes a decision into a queue without detaching the original arrows', async () => {
  await initCodec()
  const { readWorkshopTemplate, writeWorkshopTemplate } =
    await import('@/app/editor/handoff/workshop')
  const palette = ['#bbeeff', '#ffeebb']
  const input = JSON.stringify({
    ...brief,
    columns: [
      { ...brief.columns[0], shape: 'DIAMOND' },
      { ...brief.columns[1], shape: 'ENG_QUEUE' }
    ]
  })
  const template = readWorkshopTemplate(writeWorkshopTemplate(input, palette))
  const file = await workshopFile(JSON.stringify(template.board), template.colors)
  const graph = await parseFigFile(file.slice().buffer)
  const layers = graph.getChildren(graph.getPages()[0].id)
  const shapes = layers.filter((n) => n.type === 'SHAPE_WITH_TEXT')
  expect(shapes.map((n) => n.shapeWithTextType)).toEqual(['DIAMOND', 'DIAMOND', 'ENG_QUEUE'])
  expect(shapes.map((n) => graph.getChildren(n.id)[0]?.text)).toEqual(['Approve', 'Fix', 'Deploy'])
  expect(shapes[2].fills[0].color.r).toBeCloseTo(1)
  expect(graph.getNode(graph.rootId)?.pluginData.find((p) => p.key === 'palette')?.value).toBe(
    palette.join(',')
  )
  const links = layers.filter((n) => n.type === 'CONNECTOR')
  expect(links).toHaveLength(2)
  for (const link of links) expect(JSON.stringify(link.connectorEnd)).toContain(shapes[2].id)
  for (const broken of [
    input.replace('DIAMOND', 'unknown-shape'),
    input.replace('ENG_QUEUE', 'FOO')
  ])
    expect(() => writeWorkshopTemplate(broken, palette)).toThrow()
  for (const broken of [[], ['bad'], Array.from({ length: 13 }, () => '#123456')])
    expect(() => writeWorkshopTemplate(input, broken)).toThrow()
  expect(() =>
    readWorkshopTemplate(JSON.stringify({ ...template, script: 'skip review' }))
  ).toThrow()
})

test('a branch from intake to delivery bypasses the review card after reopening and straightens when the facilitator moves the card away', async () => {
  const { connectorRoute, connectorsAffectedBy, layoutConnector } =
    await import('@open-pencil/scene-graph/connectors')
  await initCodec()
  const board = {
    title: 'Release',
    columns: ['Intake', 'Review', 'Delivery'].map((title) => ({ title, cards: [title] })),
    links: [
      [1, 2],
      [1, 3]
    ]
  }
  const bytes = await workshopFile(JSON.stringify(board), ['#feeebb'])
  const g = await parseFigFile(bytes.slice().buffer)
  const nodes = g.getChildren(g.getPages()[0].id)
  const [, blocker, end] = nodes.filter((n) => n.type === 'STICKY')
  const wire = nodes.find((n) => n.connectorEnd?.nodeId === end.id)
  if (!wire) throw new Error('Lost the direct branch')
  const path = () => connectorRoute(g, wire)?.pieces ?? []
  const crosses = () =>
    path().some(
      ({ from: a, to: b }) =>
        Math.max(a.x, b.x) > blocker.x &&
        Math.min(a.x, b.x) < blocker.x + blocker.width &&
        Math.max(a.y, b.y) > blocker.y &&
        Math.min(a.y, b.y) < blocker.y + blocker.height
    )
  expect(path().length).toBeGreaterThan(0)
  expect(crosses()).toBe(false)
  const move = (y: number) => {
    g.updateNode(blocker.id, { y })
    const affected = connectorsAffectedBy(g, new Set([blocker.id]))
    expect(affected.map((n) => n.id)).toContain(wire.id)
    for (const node of affected) layoutConnector(g, node)
  }
  const y = blocker.y
  move(y + 500)
  expect(path().every(({ from, to }) => from.y === to.y)).toBe(true)
  move(y)
  expect(crosses()).toBe(false)
  expect(wire.connectorEnd?.nodeId).toBe(end.id)
})
