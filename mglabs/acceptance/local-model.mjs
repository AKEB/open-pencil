// Optional acceptance against a local OpenAI-compatible model. Only synthetic prompts.
import assert from 'node:assert/strict'

import { createEditor } from '@open-pencil/core'
import { copyFills } from '@open-pencil/scene-graph/copy'

import { tonePrompt, readTone } from '@/app/editor/handoff/assistant'
import { auroraExample, auroraPreset } from '@/app/editor/handoff/aurora'
import { campaignPreview } from '@/app/editor/handoff/brand'
import { campaignKits, insertKit } from '@/app/editor/handoff/campaign-presets'
import { alternatives, writingPrompt } from '@/app/editor/handoff/copywriting'
import { decisionQuotes, discussionPrompt } from '@/app/editor/handoff/discussion'
import { briefPrompt, readBrief } from '@/app/editor/handoff/facilitator'
import { dimensions, parseWidget } from '@/app/editor/handoff/inspector-widget'
import { appointmentExample, parseOrder } from '@/app/editor/handoff/order-form'
import { planPrompt, planAnswer } from '@/app/editor/handoff/plan-prompt'
import { validatedPreset } from '@/app/editor/handoff/retouch'
import { parseTrack } from '@/app/editor/handoff/timeline'
import { parseWorkshop, exampleBoard } from '@/app/editor/handoff/workshop'
const MODEL_RESPONSE_MS = 90000
const cards = ['Slow sign in', 'Missing invoice', 'Cannot log in'].map((after, i) => ({
  id: String(i),
  before: after,
  after
}))
const headlines = [
  { id: 'a', before: 'Private draft', after: 'Hey! Our sales went up 20% in 2026!' },
  { id: 'b', before: 'Private draft', after: 'Wow! North Star now weighs 35 kg!' }
]
const review = [
  {
    id: 'question',
    messages: [
      { id: 'start', text: 'Which day do we launch?' },
      { id: 'answer', text: 'Decision: launch on Friday.' }
    ]
  },
  { id: 'open', messages: [{ id: 'later', text: 'Which logo should we use?' }] }
]
const cases = [
  [
    'shader',
    auroraExample,
    'Create an aurora shader. Use red (#ff0000), green (#00ff00), blue (#0000ff), in order. Set balance to 42 and waviness to 65.',
    (answer) => {
      const p = auroraPreset(answer).components[0]
      assert.equal(p.type, 'Aurora')
      assert.equal(p.props.balance, 42)
      assert.equal(p.props.waviness, 65)
      assert.deepEqual(
        [p.props.colorA, p.props.colorB, p.props.colorC].map((c) => c.toLowerCase()),
        ['#ff0000', '#00ff00', '#0000ff']
      )
    }
  ],
  [
    'appointment',
    appointmentExample,
    'Create a consultation booking form. Exactly two fields Visitor and Date. Use Date for dateField. Review before confirmation, receipt Booked.',
    (s) => {
      const form = parseOrder(JSON.parse(s))
      assert.deepEqual(form.fields, ['Visitor', 'Date'])
      assert.equal(form.dateField, 'Date')
      assert.equal(form.confirmation.receipt, 'Booked')
    }
  ],
  [
    'discussion',
    '',
    '',
    (s) => {
      assert.deepEqual(decisionQuotes(review, s), [
        { thread: 'question', message: review[0].messages[1] }
      ])
    }
  ],
  [
    'copy',
    '',
    '',
    (s) => {
      const options = alternatives(s)
      for (const option of options) assert.match(option, /tea/i)
    }
  ],
  [
    'workshop',
    exampleBoard,
    'Title Release. Column Before contains exactly two cards Approve and Test. Column After contains only Deploy. Use exactly the links [[1,3],[2,3]].',
    (s) => {
      const plan = parseWorkshop(s)
      assert.deepEqual(
        plan.columns.flatMap((c) => c.cards),
        ['Approve', 'Test', 'Deploy']
      )
      assert.deepEqual(plan.links, [
        [1, 3],
        [2, 3]
      ])
    }
  ],
  [
    'tone',
    '',
    '',
    (s) => {
      const [result, second] = readTone(headlines, s)
      assert.ok(second.after.includes('North Star') && second.after.includes('35 kg'))
      assert.match(result.after, /sales/i)
      assert.doesNotMatch(result.after, /hey|private/i)
    }
  ],
  [
    'form',
    '{"title":"Order","fields":["Item"],"button":"Buy"}',
    'Book a room. Exactly two fields Guest and Date. Button Reserve.',
    (s) => {
      const f = parseOrder(JSON.parse(s))
      assert.deepEqual(f.fields, ['Guest', 'Date'])
      assert.equal(f.button, 'Reserve')
    }
  ],
  [
    'widget',
    dimensions,
    'Only width and height, in that order.',
    (s) => assert.deepEqual(JSON.parse(parseWidget(s)).fields, ['width', 'height'])
  ],
  [
    'motion',
    '[{"ms":0,"x":-25,"y":0,"opacity":0},{"ms":500,"x":0,"y":0,"opacity":1}]',
    'Use exactly two keyframes. Fade in from invisible to opaque, ending at 900 ms.',
    (s) => {
      const track = parseTrack(s)
      assert.equal(track[0].opacity, 0)
      assert.equal(track.at(-1).ms, 900)
      assert.equal(track.at(-1).opacity, 1)
    }
  ],
  [
    'paint',
    '{"exposure":0,"contrast":0,"saturation":0}',
    'Increase exposure by 0.3 and decrease saturation by 0.2, leave contrast alone.',
    (s) =>
      assert.deepEqual(JSON.parse(validatedPreset(s)), {
        exposure: 0.3,
        contrast: 0,
        saturation: -0.2
      })
  ],
  [
    'paint',
    '{"hex":"#000000","end":"#ffffff"}',
    'Create a gradient from red to blue.',
    (s) => {
      const p = JSON.parse(validatedPreset(s))
      assert.equal(p.hex.toLowerCase(), '#ff0000')
      assert.equal(p.end.toLowerCase(), '#0000ff')
      const editor = createEditor()
      const [root] = insertKit(editor, JSON.stringify(campaignKits[0]))
      const logo = editor.graph.getChildren(root).find((n) => n.name === 'Wordmark')
      assert.ok(logo?.locked)
      const original = copyFills(logo.fills)
      for (const width of [768, 1440]) {
        const { scene } = campaignPreview(editor.graph, root, width, {}, new Map(), s)
        assert.equal(scene.getNode(root).width, width)
        assert.equal(scene.getNode(root).fills[0].type, 'GRADIENT_LINEAR')
        assert.deepEqual(scene.getNode(logo.id).fills, original)
        assert.equal(scene.getNode(logo.id).text, campaignKits[0].brand)
      }
      assert.equal(editor.graph.getNode(root).fills[0].type, 'SOLID')
    }
  ],
  [
    'slides',
    '',
    '',
    (s) => {
      const b = readBrief(cards, s, { 1: 'Private note' }, 'Login, Billing')
      assert.equal(b.notes['1'], 'Private note')
      assert.ok(b.notes['0'] && b.notes['2'])
      assert.match(b.summary, /invoice|billing/i)
      assert.deepEqual(b.order, ['0', '2', '1'])
    }
  ]
]
for (const [kind, example, instruction, check] of cases) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(kind)) continue
  try {
    let content
    if (kind === 'discussion') content = discussionPrompt(review)
    else if (kind === 'copy')
      content = writingPrompt(
        'Create a button for ordering tea. Include the word tea in each option.'
      )
    else if (kind === 'tone') content = tonePrompt(headlines, 'professional', ['North Star'])
    else if (kind === 'slides')
      content = briefPrompt(
        cards,
        'Group login feedback together. Mention invoice in the summary. /no_think',
        'Login, Billing'
      )
    else content = planPrompt(kind === 'appointment' ? 'form' : kind, example, instruction)
    const response = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'qwen3:latest',
        temperature: 0,
        max_tokens: 2000,
        messages: [{ role: 'user', content }]
      }),
      signal: AbortSignal.timeout(MODEL_RESPONSE_MS)
    })
    assert.ok(response.ok)
    const answer = planAnswer((await response.json()).choices[0].message.content)
    process.stdout.write(kind + ' ' + answer.slice(0, 600) + '\n')
    check(answer)
    process.stdout.write('PASS ' + kind + '\n')
  } catch (error) {
    process.stderr.write('FAIL ' + kind + ' ' + String(error) + '\n')
    process.exitCode = 1
  }
}
