import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
await initCodec()
const io = new IORegistry(BUILTIN_IO_FORMATS)
const fills = [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
for (const [op, expected] of Object.entries({
  UNION: [255, 255, 255],
  SUBTRACT: [255, 0, 0],
  INTERSECT: [0, 255, 0],
  EXCLUDE: [255, 0, 255]
})) {
  const g = new SceneGraph(),
    page = g.getPages()[0]
  const frame = g.createNode('FRAME', page.id, { width: 60, height: 40, fills: [] })
  const shape = g.createNode('BOOLEAN_OPERATION', frame.id, {
    width: 60,
    height: 40,
    fills,
    booleanOperation: op
  })
  for (const x of [0, 20])
    g.createNode('RECTANGLE', shape.id, { x, y: 0, width: 40, height: 40, fills })
  const reopened = await parseFigFile((await exportFigFile(g)).slice().buffer)
  for (const graph of [g, reopened]) {
    const result = await io.exportContent(
      'svg',
      { graph, target: { scope: 'node', nodeId: frame.id }, fileName: 'badge.svg' },
      {}
    )
    const png = execFileSync('rsvg-convert', [], { input: result.data })
    const rgba = execFileSync('magick', ['png:-', '-depth', '8', 'rgba:-'], { input: png })
    assert.equal(rgba.length, 60 * 40 * 4)
    const alpha = [10, 30, 50].map((x) => rgba[(20 * 60 + x) * 4 + 3])
    assert.deepEqual(alpha, expected, op + ' ' + alpha)
  }
  process.stdout.write('PASS ' + op + ' before and after .fig ' + expected.join('/') + '\n')
}
