// Do not store customer names, node IDs or artwork in the recovery file.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'

import * as v from 'valibot'

import { readFigFile, populateFigPage } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
const [file, dest, mb = '6500'] = process.argv.slice(2)
assert.ok(file && dest && Number.isInteger(Number(mb)) && Number(mb) > 0)
async function digest() {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
const source = await digest()
const count = v.pipe(v.number(), v.integer(), v.minValue(0))
const checkpoint = v.strictObject({
  source: v.literal(source),
  pages: count,
  results: v.array(
    v.strictObject({ page: count, nodes: count, ms: count, rss: count, editMs: v.number() })
  )
})
const previous = Bun.file(dest)
const saved = (await previous.exists()) ? v.parse(checkpoint, await previous.json()) : null
await initCodec()
const graph = await readFigFile(Bun.file(file), { populate: 'none' })
const pages = graph.getPages()
const report = saved ?? { source, pages: pages.length, results: [] }
assert.equal(report.pages, pages.length)
assert.ok(report.results.length <= pages.length && report.results.every((r, i) => r.page === i + 1))
for (let i = report.results.length; i < pages.length; i++) {
  const start = performance.now()
  const page = pages[i]
  const prior = graph.nodes.size
  populateFigPage(graph, page.id)
  const nodes = graph.nodes.size
  const sample = graph.getChildren(page.id).find((n) => !n.locked) ?? page
  const before = performance.now(),
    old = sample.name
  graph.updateNode(sample.id, { name: 'QA-page' })
  assert.ok(graph.getNode(sample.id).name === 'QA-page')
  graph.updateNode(sample.id, { name: old })
  assert.ok(graph.getNode(sample.id).name === old)
  const editMs = performance.now() - before
  assert.equal(populateFigPage(graph, page.id), false)
  assert.equal(graph.nodes.size, nodes)
  const highWater = process.memoryUsage().rss
  if (nodes - prior > 50000) Bun.gc(true)
  const row = {
    page: i + 1,
    nodes,
    ms: Math.round(performance.now() - start),
    rss: process.memoryUsage().rss,
    editMs
  }
  report.results.push(row)
  const tmp = dest + '.' + randomUUID()
  await writeFile(tmp, JSON.stringify(report), { mode: 0o600, flag: 'wx', flush: true })
  await rename(tmp, dest)
  process.stdout.write(JSON.stringify(row) + '\n')
  if (highWater > row.rss)
    process.stdout.write(JSON.stringify({ page: i + 1, beforeGC: highWater }) + '\n')
  if (nodes >= 175000 || highWater >= Number(mb) * 1048576) break
}
assert.ok((await digest()) === source)
if (report.results.length < pages.length) process.exitCode = 75
else {
  const times = report.results.map((r) => r.editMs).sort((a, b) => a - b)
  process.stdout.write(
    JSON.stringify({
      pages: report.pages,
      peakSample: report.results.reduce((peak, r) => Math.max(peak, r.rss), 0),
      p95: times[Math.ceil(times.length * 0.95) - 1],
      unchanged: true
    }) + '\n'
  )
}
