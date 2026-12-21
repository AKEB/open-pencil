// Local only. Never write project content, names, images or IDs to a log.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

import { readFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
const [file, seconds = '3600'] = process.argv.slice(2)
const duration = Number(seconds) * 1000
assert.ok(Number.isInteger(duration) && duration > 0 && duration <= 3600000)
async function digest() {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(file)) h.update(chunk)
  return h.digest('hex')
}
const original = await digest()
await initCodec()
const opened = performance.now()
const graph = await readFigFile(Bun.file(file), { populate: 'first-page' })
const page = graph.getPages()[0]
const sample = graph
  .getChildren(page.id)
  .filter((n) => !n.locked)
  .slice(0, 100)
if (!sample.length) sample.push(page)
const report = (data) => process.stdout.write(JSON.stringify(data) + '\n')
report({
  openMs: Math.round(performance.now() - opened),
  pages: graph.getPages().length,
  nodes: graph.nodes.size,
  bytes: Bun.file(file).size
})
const initial = graph.nodes.size
const start = performance.now(),
  latencies = []
let peak = 0
const wait = 2000,
  summary = () => {
    const times = latencies.slice().sort((a, b) => a - b)
    return {
      edits: times.length,
      p50: times[Math.ceil(times.length * 0.5) - 1],
      p95: times[Math.ceil(times.length * 0.95) - 1],
      elapsed: Math.round((performance.now() - start) / 1000),
      peak
    }
  }
do {
  const before = performance.now()
  const node = sample[latencies.length % sample.length],
    old = node.name
  const name = 'QA ' + latencies.length
  graph.updateNode(node.id, { name })
  assert.ok(graph.getNode(node.id).name === name)
  graph.updateNode(node.id, { name: old })
  assert.ok(graph.getNode(node.id).name === old)
  assert.equal(graph.nodes.size, initial)
  latencies.push(performance.now() - before)
  peak = Math.max(peak, process.memoryUsage().rss)
  if (latencies.length % 30 === 0) report(summary())
  await Bun.sleep(Math.min(wait, Math.max(0, duration - (performance.now() - start))))
} while (performance.now() - start < duration)
assert.equal(await digest(), original)
report({ ...summary(), sourceUnchanged: true })
