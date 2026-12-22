// Different processes for the departing designer and the offline reviewer.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { BLACK } from '@open-pencil/scene-graph/constants'
import { computeImageHash } from '@open-pencil/scene-graph/images'
const sha = (b) => createHash('sha256').update(b).digest('hex')
function uint(i) {
  const d = Buffer.alloc(4)
  d.writeUInt32BE(i)
  return d
}
function chunk(kind, body) {
  const data = Buffer.concat([Buffer.from(kind), body])
  return Buffer.concat([uint(body.length), data, uint(crc32(data))])
}
function photo(i) {
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([uint(1), uint(1), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', deflateSync(Buffer.from([0, i % 256, i >> 8, 127, 255]))),
    chunk('IEND', Buffer.alloc(0))
  ])
}
const open = (bytes) => parseFigFile(Uint8Array.from(bytes).buffer)
const save = async (graph) => Uint8Array.from(await exportFigFile(graph))
const inventory = (g) =>
  g
    .getPages()
    .map((page) =>
      g
        .getChildren(page.id)
        .flatMap((n) =>
          n.fills.filter((f) => f.type === 'IMAGE').map((f) => sha(g.images.get(f.imageHash)))
        )
    )
const transitions = (g) =>
  g
    .getChildren(g.getPages()[0].id)
    .filter((n) => n.type === 'FRAME')
    .map((n) => [
      n.id,
      n.prototypeClick,
      n.prototypeRules.map((r) => [r.trigger, r.actions.map((a) => a.target)])
    ])
await initCodec()
if (process.argv[2] === 'review') {
  const [path, sum, expected] = process.argv.slice(3)
  const bytes = await readFile(path)
  assert.equal(sha(bytes), sum)
  const copy = await open(bytes)
  const result = inventory(copy)
  assert.equal(sha(JSON.stringify([result, transitions(copy)])), expected)
  assert.equal(result.length, 86)
  assert.equal(new Set(result.flat()).size, 2064)
  assert.ok(copy.getChildren(copy.getPages()[0].id).some((n) => n.text === '149 ₽'))
  process.stdout.write(
    JSON.stringify({
      pages: result.length,
      images: result.flat().length,
      price: 149,
      verified: true
    }) + '\n'
  )
} else {
  const folder = await mkdtemp(join(tmpdir(), 'checkout-'))
  try {
    const g = await open(await readFile(process.argv[2]))
    const pages = g.getPages()
    assert.equal(pages.length, 1)
    const oldFlows = transitions(g)
    assert.ok(oldFlows.length >= 3 && oldFlows.some((f) => f[2].length))
    for (let p = 1; p < 86; p++) pages.push(g.addPage('Gallery ' + p))
    const label = g.createNode('TEXT', pages[0].id, { text: '129 ₽' })
    for (let i = 0; i < 2064; i++) {
      const data = new Uint8Array(photo(i))
      const imageHash = computeImageHash(data)
      g.images.set(imageHash, data)
      g.createNode('RECTANGLE', pages[i % 86].id, {
        width: 20,
        height: 20,
        x: 30 * Math.floor(i / 86),
        fills: [
          {
            type: 'IMAGE',
            color: BLACK,
            opacity: 1,
            imageHash,
            imageScaleMode: 'FILL',
            visible: true
          }
        ]
      })
    }
    const expected = sha(JSON.stringify([inventory(g), oldFlows]))
    const old = await save(g)
    const baseline = sha(old)
    const edit = await open(old)
    edit.updateNode(label.id, { text: '149 ₽', derivedTextGlyphs: null })
    const output = await save(edit)
    assert.equal(sha(old), baseline)
    assert.notEqual(sha(output), baseline)
    assert.equal((await open(old)).getNode(label.id).text, '129 ₽')
    const path = join(folder, 'copy.fig')
    await writeFile(path, output, { flag: 'wx' })
    const modified = output.slice()
    modified[modified.length - 1] ^= 1
    assert.notEqual(sha(modified), sha(output))
    const child = Bun.spawn(
      [process.execPath, import.meta.path, 'review', path, sha(output), expected],
      { stdout: 'inherit', stderr: 'inherit' }
    )
    assert.equal(await child.exited, 0)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
