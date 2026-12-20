import { uniq } from 'es-toolkit'
import * as v from 'valibot'

import { createDocumentGraph } from '@open-pencil/core'
import { boundEndpoint, createConnector } from '@open-pencil/scene-graph/connectors'
import { createShapeWithText, createSticky } from '@open-pencil/scene-graph/generated'
import { SHAPE_WITH_TEXT_TYPES } from '@open-pencil/scene-graph/shape-with-text'

import { pigment } from './palette'

const titleSchema = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(36))
const cardSchema = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(96))
const indexSchema = v.pipe(v.number(), v.integer(), v.minValue(1))
const boardSchema = v.strictObject({
  title: titleSchema,
  columns: v.pipe(
    v.array(
      v.strictObject({
        title: titleSchema,
        shape: v.optional(v.picklist(SHAPE_WITH_TEXT_TYPES)),
        cards: v.pipe(v.array(cardSchema), v.minLength(1), v.maxLength(12))
      })
    ),
    v.minLength(1),
    v.maxLength(8)
  ),
  links: v.pipe(v.array(v.strictTuple([indexSchema, indexSchema])), v.maxLength(72))
})
export const exampleBoard = JSON.stringify({
  title: 'Launch',
  columns: [
    { title: 'Before', cards: ['Review', 'Test'] },
    { title: 'After', cards: ['Publish'] }
  ],
  links: [
    [1, 3],
    [2, 3]
  ]
})
export function parseWorkshop(raw: string) {
  const board = v.parse(v.pipe(v.string(), v.maxLength(12000), v.parseJson(), boardSchema), raw)
  const count = board.columns.reduce((sum, c) => sum + c.cards.length, 0)
  const arrows = new Set<string>()
  if (count > 48) throw new Error('Too many cards')
  for (const [a, b] of board.links) {
    const key = a + '-' + b
    if (a === b || a > count || b > count || arrows.has(key)) throw new Error('Invalid arrow')
    arrows.add(key)
  }
  return board
}
export function checkedBoard(raw: string) {
  return JSON.stringify(parseWorkshop(raw))
}
const templateSchema = v.strictObject({
  version: v.literal(1),
  colors: v.pipe(
    v.array(v.pipe(v.string(), v.toLowerCase(), v.regex(/^#[0-9a-f]{6}$/))),
    v.minLength(1),
    v.maxLength(12)
  ),
  board: boardSchema
})
export function readWorkshopTemplate(text: string) {
  const parsed = v.parse(
    v.pipe(v.string(), v.maxLength(16000), v.parseJson(), templateSchema),
    text
  )
  parseWorkshop(JSON.stringify(parsed.board))
  return parsed
}
export function writeWorkshopTemplate(raw: string, colors: string[]) {
  return JSON.stringify(
    readWorkshopTemplate(JSON.stringify({ version: 1, board: parseWorkshop(raw), colors }))
  )
}
export async function workshopFile(raw: string, palette: string[]) {
  const plan = parseWorkshop(raw)
  const colors = palette.map(pigment)
  if (!colors.length) throw new Error('Missing palette')
  const graph = createDocumentGraph('board', 'light')
  const root = graph.getNode(graph.rootId)
  if (root)
    graph.updateNode(root.id, {
      pluginData: [
        ...root.pluginData,
        {
          pluginId: 'mglabs-board',
          key: 'palette',
          value: uniq(palette.map((c) => c.toLowerCase())).join(',')
        }
      ]
    })
  const page = graph.getPages()[0].id
  const ids: string[] = []
  function heading(text: string, x: number, y: number, width: number, fontSize: number) {
    graph.createNode('TEXT', page, {
      x,
      y,
      width,
      height: 86,
      fontSize,
      name: text,
      text,
      fills: [{ type: 'SOLID', color: pigment('#19243b'), opacity: 1, visible: true }]
    })
  }
  heading(plan.title, 0, 0, 1080, 40)
  for (const [i, column] of plan.columns.entries()) {
    const x = i * 420
    heading(column.title, x, 100, 360, 26)
    for (const [row, text] of column.cards.entries()) {
      const position = { x, y: 200 + row * 320, name: text }
      const color = colors[i % colors.length]
      const sticky = column.shape
        ? createShapeWithText(
            graph,
            page,
            {
              ...position,
              shapeWithTextType: column.shape,
              width: 300,
              height: 220,
              fills: [{ type: 'SOLID', visible: true, opacity: 1, color }]
            },
            { text }
          )
        : createSticky(graph, page, { text, color, authorVisible: false }, position)
      ids.push(sticky.id)
    }
  }
  for (const [a, b] of plan.links)
    createConnector(
      graph,
      page,
      {
        start: boundEndpoint(ids[a - 1]),
        end: boundEndpoint(ids[b - 1]),
        endCap: 'ARROW_LINES',
        lineType: 'ELBOWED'
      },
      { pluginData: [{ pluginId: 'mglabs-handoff', key: 'route', value: 'cards' }] }
    )
  const { exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  return exportFigFile(graph)
}
