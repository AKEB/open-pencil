import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { parseOrder } from '@/app/editor/handoff/order-form'
import { planPrompt } from '@/app/editor/handoff/plan-prompt'
import { captureScreen, reviewPlan } from '@/app/editor/handoff/plan-review'

test('a product manager reviews a booking brief, corrects a date field and cancels without creating screens or sending private layers', () => {
  const editor = createEditor()
  const { graph, state } = editor
  const page = state.currentPageId
  const root = graph.createNode('FRAME', page, { name: 'Visit', width: 390, height: 844 })
  const group = graph.createNode('GROUP', root.id, { name: 'When' })
  const label = graph.createNode('TEXT', group.id, { name: 'Label', text: 'Appointment date' })
  graph.createNode('TEXT', page, { text: 'Private sibling' })
  graph.createNode('TEXT', root.id, { visible: false, text: 'Internal contact' })
  const restricted = graph.createNode('FRAME', root.id, { locked: true })
  graph.createNode('TEXT', restricted.id, { text: 'Legal hold' })
  graph.createNode('TEXT', root.id, { text: 'https://secret.example.com' })
  const before = graph.getChildren(page).map((n) => n.id)
  const capture = () => captureScreen(graph, page, [root.id])
  const approved = capture()
  const request = planPrompt('form', '{}', 'Choose a specialist', approved)
  expect(request).toContain('Appointment date')
  expect(request).not.toMatch(/Private|Internal|Legal|secret/)
  expect(JSON.parse(approved).children[0].children[0].type).toBe('TEXT')
  expect(() => captureScreen(graph, page, [root.id, group.id])).toThrow()
  graph.updateNode(label.id, { text: 'Time and date' })
  expect(capture()).not.toBe(approved)
  const validate = (value: string) => JSON.stringify(parseOrder(JSON.parse(value)))
  const draft = JSON.stringify({ title: 'Visit', fields: ['Day'], button: 'Confirm' })
  const reviewed = reviewPlan(draft.replace('Day', 'Appointment date'), validate)
  expect(JSON.parse(reviewed).fields).toEqual(['Appointment date'])
  expect(() => reviewPlan(draft.replace('Day', '<script>'), validate)).toThrow()
  expect(graph.getChildren(page).map((n) => n.id)).toEqual(before)
})

test('approved product components retain visible hierarchy and spacing without sharing master metadata or hidden options', () => {
  const { graph, state } = createEditor()
  const root = graph.createNode('FRAME', state.currentPageId, {
    layoutMode: 'VERTICAL',
    itemSpacing: 16
  })
  const master = graph.createNode('COMPONENT', state.currentPageId, { name: 'Card' })
  graph.createNode('TEXT', master.id, { text: 'Coffee' })
  graph.createNode('TEXT', master.id, { text: 'wholesale', visible: false })
  graph.createInstance(master.id, root.id)
  const json = captureScreen(graph, state.currentPageId, [root.id])
  expect(JSON.parse(json)).toMatchObject({
    layout: 'VERTICAL',
    gap: 16,
    children: [{ type: 'INSTANCE', children: [{ text: 'Coffee' }] }]
  })
  expect(json).not.toContain('wholesale')
  expect(json).not.toContain('Card')
  expect(json).not.toContain(master.id)
})
