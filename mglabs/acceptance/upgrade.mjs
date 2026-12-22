import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { inventory } from '../supply.mjs'

await initCodec()
const [prior, current, from = '0.19.0', to = '0.20.0'] = process.argv.slice(2)
function checkout(graph) {
  return graph
    .getPages()
    .flatMap((p) =>
      graph
        .getChildren(p.id)
        .map((n) => [n.id, n.prototypeStart, n.prototypeClick, n.width, n.height])
    )
}
for (const [folder, version] of [
  [prior, from],
  [current, to],
  [prior, from]
]) {
  const artifacts = await inventory(join(folder, 'publish'), version)
  assert.equal(artifacts.artifacts.length, 8)
  const receipt = JSON.parse(await readFile(join(folder, 'inventory.json'), 'utf8'))
  assert.deepEqual(artifacts.artifacts, receipt.artifacts)
  for (const platform of ['apple-silicon', 'intel']) {
    for (const [step, count] of [
      ['original', 3],
      ['edit', 6],
      ['reopen', 12]
    ]) {
      const file = join(folder, step + '-' + platform + '.fig')
      const original = await readFile(file)
      const graph = await parseFigFile(Uint8Array.from(original).buffer)
      const screens = checkout(graph)
      assert.equal(screens.length, count)
      const page = graph.getPages()[0]
      graph.updateNode(page.id, { name: 'New promotion' })
      const saved = await exportFigFile(graph)
      const opened = await parseFigFile(saved.slice().buffer)
      assert.equal(opened.getPages()[0].name, 'New promotion')
      assert.deepEqual(checkout(opened), screens)
      assert.deepEqual(await readFile(file), original)
    }
    process.stdout.write(
      JSON.stringify({ version, platform, screens: [3, 6, 12], originalUnchanged: true }) + '\n'
    )
  }
}
