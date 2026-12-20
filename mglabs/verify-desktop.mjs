import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

// Each duplicated checkout must keep its own key transition, timed confirmation and direct link.
await initCodec()
const [file, count] = process.argv.slice(2)
const expected = Number(count)
assert.ok([3, 6, 12].includes(expected), 'Expected screen count must be 3, 6 or 12')
const graph = await parseFigFile(Uint8Array.from(await readFile(file)).buffer)
const frames = Array.from(graph.getAllNodes()).filter((n) => n.type === 'FRAME' && n.parentId)
assert.equal(frames.length, expected)
const screens = new Map(frames.map((frame) => [frame.id, frame]))
const seen = new Set()
function visit(id, name) {
  const frame = screens.get(id)
  assert.equal(frame?.name, name)
  assert.ok(!seen.has(id), 'Two copies share the same ' + name)
  seen.add(id)
  return frame
}
function destination(frame, trigger) {
  const rule = frame.prototypeRules.find((r) => r.trigger === trigger)
  assert.ok(rule, 'Missing ' + trigger)
  if (trigger === 'ON_KEY_DOWN') assert.equal(rule.key, 65)
  else assert.equal(rule.delay, 800)
  const action = rule.actions.find((a) => a.kind === 'NAVIGATE')
  assert.ok(action?.target, 'Missing navigation')
  return action.target
}
for (const offer of frames.filter((n) => n.name === 'Offers')) {
  visit(offer.id, 'Offers')
  const confirm = visit(destination(offer, 'ON_KEY_DOWN'), 'Confirm')
  const receipt = visit(destination(confirm, 'AFTER_TIMEOUT'), 'Receipt')
  assert.equal(offer.prototypeClick, receipt.id)
}
assert.equal(seen.size, expected)
process.stdout.write(
  String('Verified ' + expected + ' screens and ' + seen.size / 3 + ' independent checkout flows') +
    '\n'
)
