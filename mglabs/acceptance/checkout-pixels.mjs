import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

import { chromium, webkit } from '@playwright/test'

import { createEditor } from '@open-pencil/core'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { renderNodesToSVG } from '@open-pencil/core/io/formats/svg'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { polygonBlob } from '@open-pencil/test-support/geometry'

const dir = 'scratch/checkout-145'
await mkdir(dir, { recursive: true })
await initCodec()
const graph = new SceneGraph()
const page = graph.getPages()[0]
const frame = graph.createNode('FRAME', page.id, {
  name: 'Checkout',
  width: 240,
  height: 120,
  fills: []
})
const card = (g) => new FigmaAPI(g).currentPage.findOne((node) => node.name === 'Checkout')
card(graph).layoutGrids = [
  {
    pattern: 'COLUMNS',
    alignment: 'STRETCH',
    count: 4,
    gutterSize: 8,
    offset: 0,
    visible: true,
    color: { r: 1, g: 0, b: 0, a: 0.25 }
  }
]
const red = { r: 1, g: 0, b: 0, a: 1 },
  blue = { r: 0, g: 0, b: 1, a: 1 }
const square = (a, b) =>
  polygonBlob([
    { x: a, y: a },
    { x: b, y: a },
    { x: b, y: b },
    { x: a, y: b }
  ])
graph.createNode('VECTOR', frame.id, {
  x: 140,
  y: 10,
  width: 80,
  height: 80,
  name: 'Badge',
  fills: [{ type: 'SOLID', color: red, opacity: 1, visible: true }],
  fillGeometry: [
    { windingRule: 'EVENODD', commandsBlob: Uint8Array.from([...square(0, 80), ...square(20, 60)]) }
  ]
})
const area = graph.createNode('FRAME', frame.id, {
  name: 'Crop',
  width: 120,
  height: 110,
  fills: []
})
graph.createNode('ELLIPSE', area.id, {
  width: 100,
  height: 100,
  isMask: true,
  maskType: 'ALPHA',
  fills: [{ type: 'SOLID', color: red, opacity: 1, visible: true }]
})
graph.createNode('RECTANGLE', area.id, {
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

const editor = createEditor()
editor.replaceGraph(graph)
const svg = () => renderNodesToSVG(graph, page.id, [frame.id], { xmlDeclaration: false })
const baseline = svg()
const offer = graph.getChildren(area.id).find((n) => n.name === 'Offer')
assert.ok(offer)
editor.updateNodeWithUndo(offer.id, { visible: false })
assert.notEqual(svg(), baseline)
editor.undo.undo()
assert.equal(svg(), baseline)
editor.updateNodeWithUndo(offer.id, { width: 94 })
const resized = svg()
assert.notEqual(resized, baseline)
editor.undo.undo()
assert.equal(svg(), baseline)
editor.undo.redo()
assert.equal(svg(), resized)
const edited = await parseFigFile((await exportFigFile(graph)).slice().buffer)
assert.equal(edited.getNode(offer.id).width, 94)
assert.equal(edited.getNode(offer.id).visible, true)
editor.undo.undo()
assert.equal(svg(), baseline)
const saved = await exportFigFile(graph)
await writeFile(dir + '/order.fig', saved)
const reopened = await parseFigFile(saved.slice().buffer)
assert.equal(card(reopened).layoutGrids[0].count, 4)
function structure(scene) {
  const visit = (id) => {
    const n = scene.getNode(id)
    return {
      type: n.type,
      name: n.name,
      size: [n.width, n.height],
      fills: n.fills.map((f) => f.type),
      effects: n.effects.map((f) => f.type),
      mask: n.mask,
      children: n.childIds.map(visit)
    }
  }
  return visit(frame.id)
}
assert.deepEqual(structure(reopened), structure(graph))
const images = [graph, reopened].map((g) =>
  renderNodesToSVG(g, g.getPages()[0].id, [frame.id], { xmlDeclaration: false })
)
for (const [i, svg] of images.entries()) {
  assert.ok(svg)
  await writeFile(dir + '/' + i + '.svg', svg)
}
function verify(stats) {
  assert.equal(stats.changed, 0)
  for (const pixel of [stats.corner, stats.hole, stats.outside]) assert.equal(pixel[3], 0)
  assert.deepEqual(stats.rim, [255, 0, 0, 255])
  assert.ok(stats.left[0] > stats.right[0] && stats.right[2] > stats.left[2])
  assert.equal(stats.left[3], 255)
  assert.equal(stats.right[3], 255)
}
function convert(args) {
  const result = Bun.spawnSync(args)
  assert.equal(result.exitCode, 0, result.stderr.toString())
  return result.stdout
}
if (process.argv.includes('--raster')) {
  for (const scale of [1, 1.5, 2]) {
    const pixels = images.map((_, i) => {
      const input = dir + '/' + i + '.svg',
        output = dir + '/' + i + '-' + scale + '.png'
      convert([
        'rsvg-convert',
        '-w',
        String(240 * scale),
        '-h',
        String(120 * scale),
        '-o',
        output,
        input
      ])
      const bytes = convert(['magick', output, '-depth', '8', 'rgba:-'])
      assert.equal(bytes.length, 240 * 120 * 4 * scale * scale)
      return bytes
    })
    const sample = (x, y) => {
      const off = 4 * (Math.floor(y * scale) * 240 * scale + Math.floor(x * scale))
      return Array.from(pixels[1].subarray(off, off + 4))
    }
    const stats = {
      engine: 'librsvg',
      scale,
      changed: pixels[0].reduce((n, b, i) => n + Number(b !== pixels[1][i]), 0),
      left: sample(15, 50),
      right: sample(85, 50),
      corner: sample(2, 2),
      rim: sample(146, 16),
      hole: sample(180, 50),
      outside: sample(228, 96)
    }
    process.stdout.write(JSON.stringify(stats) + '\n')
    verify(stats)
  }
} else
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
    try {
      const page = await browser.newPage()
      for (const scale of [1, 1.5, 2]) {
        const result = await page.evaluate(
          async ({ images, scale }) => {
            const canvas = document.createElement('canvas')
            canvas.width = 240 * scale
            canvas.height = 120 * scale
            const ctx = canvas.getContext('2d', { willReadFrequently: true })
            const png = []
            const pixels = []
            for (const svg of images) {
              const image = new Image()
              image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
              try {
                await image.decode()
              } finally {
                URL.revokeObjectURL(image.src)
              }
              ctx.clearRect(0, 0, canvas.width, canvas.height)
              ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
              const snapshot = await new Promise((resolve) => {
                canvas.toBlob(resolve)
              })
              png.push(Array.from(new Uint8Array(await snapshot.arrayBuffer())))
              pixels.push(ctx.getImageData(0, 0, canvas.width, canvas.height).data)
            }
            const sample = (x, y) => {
              const off = 4 * (Math.floor(y * scale) * canvas.width + Math.floor(x * scale))
              return Array.from(pixels[1].slice(off, off + 4))
            }
            let changed = 0,
              alpha = 0
            for (let i = 0; i < pixels[0].length; i++)
              if (pixels[0][i] !== pixels[1][i]) {
                changed++
                if (i % 4 === 3) alpha++
              }
            return {
              changed,
              alpha,
              png,
              left: sample(15, 50),
              right: sample(85, 50),
              corner: sample(2, 2),
              rim: sample(146, 16),
              hole: sample(180, 50),
              outside: sample(228, 96)
            }
          },
          { images, scale }
        )
        const { png, ...stats } = result
        for (const [i, data] of png.entries())
          await writeFile(
            dir + '/' + engine.name() + '-' + scale + 'x-' + i + '.png',
            Uint8Array.from(data)
          )
        process.stdout.write(JSON.stringify({ engine: engine.name(), scale, ...stats }) + '\n')
        verify(stats)
      }
    } finally {
      await browser.close()
    }
  }
