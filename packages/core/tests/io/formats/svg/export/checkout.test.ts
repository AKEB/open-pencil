import { test, expect } from 'bun:test'

import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

import { exportFigFile, parseFigFile } from '#core/io/formats/fig'

import { exportSVGOrThrow } from './helpers'

test('a merchant exports the same masked gradient and shadow after reopening checkout in FIG', async () => {
  await initCodec()
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const frame = graph.createNode('FRAME', page.id, { name: 'Checkout', width: 240, height: 120 })
  const red = { r: 1, g: 0, b: 0, a: 1 },
    blue = { r: 0, g: 0, b: 1, a: 1 }
  graph.createNode('ELLIPSE', frame.id, {
    width: 100,
    height: 100,
    isMask: true,
    maskType: 'ALPHA',
    fills: [{ type: 'SOLID', color: red, opacity: 1, visible: true }]
  })
  const button = graph.createNode('RECTANGLE', frame.id, {
    name: 'Offer',
    width: 120,
    height: 100,
    fills: [
      {
        type: 'GRADIENT_LINEAR',
        color: red,
        opacity: 1,
        visible: true,
        gradientStops: [
          { position: 0, color: red },
          { position: 1, color: blue }
        ],
        gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
      }
    ],
    effects: [
      {
        type: 'DROP_SHADOW',
        color: blue,
        visible: true,
        offset: { x: 3, y: 2 },
        radius: 4,
        spread: 0
      }
    ]
  })
  const reopened = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  expect(reopened.getNode(button.id)?.width).toBe(120)
  for (const source of [graph, reopened]) {
    const svg = exportSVGOrThrow(source, [frame.id])
    expect(svg).toContain('<linearGradient')
    expect(svg).toContain('<filter')
    expect(svg).toMatch(/<(mask|clipPath)/)
    expect(svg).not.toMatch(/NaN|Infinity/)
  }
})
