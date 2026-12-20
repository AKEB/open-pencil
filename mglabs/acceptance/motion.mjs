import assert from 'node:assert/strict'

import { chromium, webkit } from '@playwright/test'

import { renderNodesToSVG } from '@open-pencil/core/io/formats/svg'
import { SceneGraph } from '@open-pencil/scene-graph'
import { svgDataURL } from '@open-pencil/scene-graph/images'

import { smartTween } from '@/app/editor/handoff/playback'

function screen(row, x, rotation) {
  const graph = row.graph
  const root = graph.createNode('FRAME', row.page, {
    width: 200,
    height: 140,
    name: 'Screen',
    clipsContent: true,
    fills: []
  })
  const window = graph.createNode('FRAME', root.id, {
    name: 'Window',
    x,
    y: 22,
    width: 82,
    height: 90,
    clipsContent: true,
    fills: []
  })
  const group = graph.createNode('FRAME', window.id, {
    name: 'Card',
    x: 6,
    y: 4,
    width: 76,
    height: 76,
    fills: []
  })
  const mark = graph.createNode('RECTANGLE', group.id, {
    name: 'Product',
    x: -17,
    y: 25,
    width: 115,
    height: 24,
    rotation,
    fills: [{ type: 'SOLID', color: { r: 0.7, g: 0.4, b: 0.6, a: 1 }, visible: true, opacity: 1 }]
  })
  return { root, mark, window }
}
function scene() {
  const graph = new SceneGraph()
  return { graph, page: graph.getPages()[0].id }
}
const row = scene()
const before = screen(row, 12, -35)
const after = screen(row, 92, 45)
const tween = smartTween(row.graph, row.page, before.root, after.root)
assert.ok(tween)
const comparisons = []
for (const [time, x, angle] of [
  [0.25, 32, -15],
  [0.5, 52, 5],
  [0.75, 72, 25]
]) {
  const expected = scene()
  const reference = screen(expected, x, angle)
  const frame = tween(time)
  comparisons.push([
    renderNodesToSVG(expected.graph, expected.page, [reference.root.id]),
    renderNodesToSVG(frame, row.page, [after.root.id])
  ])
}
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    const page = await browser.newPage()
    for (const pair of comparisons) {
      const { ink, diff } = await page.evaluate(async (pair) => {
        async function pixels(svg) {
          const img = new Image()
          img.src = svg
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = 200
          canvas.height = 140
          const ctx = canvas.getContext('2d')
          ctx.drawImage(img, 0, 0)
          return ctx.getImageData(0, 0, 200, 140).data
        }
        const [a, b] = await Promise.all(pair.map(pixels))
        return {
          ink: a.filter((v, i) => i % 4 === 3 && v > 128).length,
          diff: a.filter((v, i) => v !== b[i]).length
        }
      }, pair.map(svgDataURL))
      assert.ok(ink > 500 && ink < 2600)
      assert.equal(diff, 0)
    }
    process.stdout.write(
      engine.name() + ' nested clipping and rotation at 25%, 50%, 75% matched all pixels\n'
    )
  } finally {
    await browser.close()
  }
}
assert.equal(before.mark.rotation, -35)
assert.equal(after.mark.rotation, 45)
