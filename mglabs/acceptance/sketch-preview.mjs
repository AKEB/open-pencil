import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { unzipSync } from 'fflate'

import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { sketchImport } from '../interchange.mjs'

// sketch-hq/sketch-assistants, symbols-no-unused/__tests__/used-in-override.sketch
const bytes = await readFile(process.argv[2])
const { graph: source, warnings } = sketchImport(bytes)
assert.deepEqual(warnings, [])
await initCodec()
const graph = await parseFigFile((await exportFigFile(source)).slice().buffer)
const page = graph.getPages()[0]
const nodes = graph.getChildren(page.id)
const ck = await getCanvasKit()
const renderer = new SkiaRenderer(ck, ck.MakeSurface(1, 1))
function decode(data) {
  const image = ck.MakeImageFromEncoded(data)
  try {
    const width = image.width(),
      height = image.height()
    const pixels = image.readPixels(0, 0, {
      width,
      height,
      alphaType: ck.AlphaType.Unpremul,
      colorType: ck.ColorType.RGBA_8888,
      colorSpace: ck.ColorSpace.SRGB
    })
    return { width, height, pixels }
  } finally {
    image.delete()
  }
}
try {
  const ref = decode(unzipSync(bytes)['previews/preview.png'])
  // Sketch rounds the exported world bounds out to whole pixels, including the half-pixel border.
  const [main] = nodes
  nodes.push(
    graph.createNode('RECTANGLE', page.id, {
      x: main.x - 1,
      y: main.y - 1,
      width: main.width + 2,
      height: main.height + 2,
      fills: []
    })
  )
  const rendered = decode(
    renderNodesToImage(
      ck,
      renderer,
      graph,
      page.id,
      nodes.map((n) => n.id),
      { scale: 1, format: 'PNG', useAbsoluteBounds: true, trimTransparent: false }
    )
  )
  const dx = (ref.width - rendered.width) / 2,
    dy = (ref.height - rendered.height) / 2
  console.warn(
    ref.width,
    ref.height,
    rendered.width,
    rendered.height,
    nodes.map((n) => n.name)
  )
  assert.ok(Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && Number.isInteger(dx) && Number.isInteger(dy))
  let bad = 0,
    total = 0
  for (let y = 0; y < ref.height; y++)
    for (let x = 0; x < ref.width; x++) {
      const i = (y * ref.width + x) * 4
      const j = ((y - dy) * rendered.width + x - dx) * 4
      let worst = 0
      for (let c = 0; c < 4; c++) {
        const actual =
          x < dx || x >= ref.width - dx || y < dy || y >= ref.height - dy
            ? 0
            : rendered.pixels[j + c]
        const delta = Math.abs(ref.pixels[i + c] - actual)
        total += delta
        worst = Math.max(worst, delta)
      }
      if (worst > 12) bad++
    }
  const pixels = ref.width * ref.height
  console.warn(
    'Preview',
    ref.width,
    ref.height,
    'render',
    rendered.width,
    rendered.height,
    'bad',
    bad,
    'pixels',
    pixels,
    'MAE',
    total / (pixels * 4)
  )
  assert.ok(bad / pixels < 0.025 && total / (pixels * 4) < 4)
} finally {
  renderer.destroy()
}
