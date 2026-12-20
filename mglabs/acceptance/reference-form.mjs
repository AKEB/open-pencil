import assert from 'node:assert/strict'

import * as v from 'valibot'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { insertOrder, parseOrder } from '@/app/editor/handoff/order-form'
import { planPrompt, planAnswer } from '@/app/editor/handoff/plan-prompt'
import { captureScreen } from '@/app/editor/handoff/plan-review'

const deadline = 90000
await initCodec()
const editor = createEditor()
const graph = editor.graph
const page = editor.state.currentPageId
const sample = graph.createNode('FRAME', page, {
  name: 'Registration form',
  width: 400,
  height: 500
})
for (const [name, text, y] of [
  ['Heading', 'Team training', 20],
  ['Label', 'Employee', 90],
  ['Label', 'Department', 190],
  ['Submit', 'Enroll', 300]
]) {
  graph.createNode('TEXT', sample.id, { name, text, y, width: 288, height: 36 })
}
for (const exclusion of [
  { visible: false },
  { opacity: 0 },
  { internalOnly: true },
  { locked: true }
]) {
  graph.createNode('TEXT', sample.id, { text: 'Private code', ...exclusion })
}
graph.createNode('TEXT', page, { text: 'Private client' })
const screen = captureScreen(graph, page, [sample.id])
const content = planPrompt(
  'form',
  '{"title":"Order","fields":["Name"],"button":"Next"}',
  'Reproduce the screen exactly. Take title from Heading, fields from both Label nodes in order, button from Submit. Use only the visible text, no extra words.',
  screen
)
assert.doesNotMatch(content, /Private/)
const response = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
  method: 'POST',
  redirect: 'error',
  headers: { 'content-type': 'application/json' },
  signal: AbortSignal.timeout(deadline),
  body: JSON.stringify({
    model: 'qwen3:latest',
    temperature: 0,
    max_tokens: 1000,
    messages: [{ role: 'user', content }]
  })
})
assert.ok(response.ok)
const data = v.parse(
  v.object({ choices: v.array(v.object({ message: v.object({ content: v.string() }) })) }),
  await response.json()
)
const plan = parseOrder(
  v.parse(v.pipe(v.string(), v.parseJson()), planAnswer(data.choices[0].message.content))
)
assert.deepEqual(plan, {
  title: 'Team training',
  fields: ['Employee', 'Department'],
  button: 'Enroll'
})
const id = insertOrder(editor, plan, { review: 'Review', back: 'Edit' }, {}, true)
const output = await parseFigFile((await exportFigFile(graph)).slice().buffer)
const layers = output.getChildren(id)
assert.deepEqual(
  layers.filter((n) => n.type === 'TEXT').map((n) => n.text),
  ['Team training', 'Employee', 'Department']
)
const submit = layers.find((n) => n.name === 'Submit')
assert.equal(submit.type, 'COMPONENT')
assert.equal(output.getChildren(submit.id)[0].text, 'Enroll')
assert.equal(output.getNode(submit.prototypeClick).name, 'Review')
process.stdout.write('Reference screen → Qwen3 → editable .fig passed\n')
