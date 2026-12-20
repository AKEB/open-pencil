// Two independent sessions, synthetic data and a loopback model. No production input.
import assert from 'node:assert/strict'

import { createEditor } from '@open-pencil/core'

import { assetSummary, tableFields } from '@/app/editor/handoff/form-assets'
import { insertOrder, parseOrder, appointmentExample } from '@/app/editor/handoff/order-form'
import { pigment } from '@/app/editor/handoff/palette'
import { planAnswer, planPrompt } from '@/app/editor/handoff/plan-prompt'

const MODEL_TIMEOUT_MS = 120000
const { theme, request } = await new Response(Bun.stdin.stream()).json()
const fields = tableFields('field\ttype\nVisitor\ttext\nDate\tdate')

const prompt = planPrompt('form', appointmentExample, request, '', assetSummary({ theme }, fields))
assert.ok(!prompt.includes('Private source') && !prompt.includes('@example.com'))
const response = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
  method: 'POST',
  redirect: 'error',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    model: 'qwen3:latest',
    temperature: 0,
    reasoning_effort: 'none',
    max_tokens: 2000,
    messages: [{ role: 'user', content: prompt }]
  }),
  signal: AbortSignal.timeout(MODEL_TIMEOUT_MS)
})
assert.ok(response.ok)
const result = parseOrder(
  JSON.parse(planAnswer((await response.json()).choices[0].message.content))
)
assert.deepEqual(result.fields, fields.fields)
assert.equal(result.dateField, fields.dateField)
assert.ok(result.confirmation)
const editor = createEditor()
const root = insertOrder(editor, result, { review: 'Check', back: 'Back' }, { theme })
assert.equal(editor.graph.getChildren(editor.state.currentPageId).length, 3)
assert.deepEqual(
  editor.graph.getChildren(root).find((n) => n.name === 'Submit').fills[0].color,
  pigment('#440077')
)
