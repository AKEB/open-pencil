import { expect, test } from 'bun:test'

import { SceneGraph, type PrototypeAction } from '@open-pencil/scene-graph'
import { parsePrototypeExpression } from '@open-pencil/scene-graph/variables'

import { executeLogic } from '@/app/editor/handoff/logic'
import { sceneFor } from '@/app/editor/handoff/playback'

function setup() {
  const doc = new SceneGraph()
  const page = doc.getPages()[0].id
  doc.addCollection({
    id: 'set',
    name: 'Seats',
    defaultModeId: 'a',
    modes: [
      { modeId: 'a', name: 'A' },
      { modeId: 'b', name: 'B' }
    ],
    variableIds: []
  })
  doc.addVariable({
    id: 'n',
    collectionId: 'set',
    type: 'FLOAT',
    name: 'Count',
    valuesByMode: { a: 0, b: 9 },
    description: '',
    hiddenFromPublishing: false,
    codeSyntax: {}
  })
  const frame = doc.createNode('FRAME', page)
  const label = doc.createNode('TEXT', frame.id, { text: '0', boundVariables: { text: 'n' } })
  const g = sceneFor(doc, page)
  const run = (...actions: PrototypeAction[]) => [
    ...executeLogic(g, frame.id, actions, () => undefined)
  ]
  return { doc, page, frame, label, g, run }
}
test('sequential actions use live values, first matching branch and mode, reset on restart', () => {
  const { doc, page, frame, label, g, run } = setup()
  const increment = {
    kind: 'SET_VARIABLE',
    variableId: 'n',
    value: parsePrototypeExpression(g, '{Count} + 1', 'FLOAT')
  }
  const select = {
    kind: 'CONDITIONAL',
    branches: [
      {
        condition: parsePrototypeExpression(g, '{Count} > 1', 'BOOLEAN'),
        actions: [{ kind: 'BACK' }]
      },
      {
        condition: parsePrototypeExpression(g, '{Count} == 1', 'BOOLEAN'),
        actions: [{ kind: 'CLOSE' }]
      },
      { actions: [{ kind: 'NAVIGATE', target: 'zero' }] }
    ]
  }
  expect(run(select)[0].target).toBe('zero')
  expect(run(increment, select)).toEqual([{ kind: 'CLOSE' }])
  expect(g.getNode(label.id)?.text).toBe('1')
  expect(run(increment, select)).toEqual([{ kind: 'BACK' }])
  run({ kind: 'SET_VARIABLE_MODE', collectionId: 'set', modeId: 'b' })
  expect(g.resolveVariableForNode(frame.id, 'n')).toBe(9)
  expect(g.getNode(label.id)?.text).toBe('9')
  expect(doc.getNode(label.id)?.text).toBe('0')
  expect(sceneFor(doc, page).resolveVariableForNode(frame.id, 'n')).toBe(0)
})
test('bad input, missing references, invalid modes and divide by zero stop a chain', () => {
  const { g, run, frame } = setup()
  expect(() => parsePrototypeExpression(g, '{Count} + 1', 'BOOLEAN')).toThrow()
  expect(() => parsePrototypeExpression(g, '{Missing}', 'FLOAT')).toThrow()
  for (const value of [
    'wrong',
    { aliasId: 'gone' },
    parsePrototypeExpression(g, '1 / 0', 'FLOAT')
  ]) {
    expect(() => run({ kind: 'SET_VARIABLE', variableId: 'n', value })).toThrow()
  }
  expect(() => run({ kind: 'SET_VARIABLE_MODE', collectionId: 'set', modeId: 'missing' })).toThrow()
  expect(() => run({ kind: 'CONDITIONAL', branches: [{ condition: 1, actions: [] }] })).toThrow()
  expect(g.resolveVariableForNode(frame.id, 'n')).toBe(0)
})

test('string concatenation, boolean operators and nested branches use only the first match', () => {
  const { g, run, frame } = setup()
  const name = g.createVariable('Name', 'STRING', 'set', 'Room')
  const flag = g.createVariable('Flag', 'BOOLEAN', 'set', false)
  const assign = (variableId: string, value: PrototypeAction['value']) => ({
    kind: 'SET_VARIABLE',
    variableId,
    value
  })
  expect(
    run(
      assign(name.id, parsePrototypeExpression(g, '{Name} + " " + ({Count} + 2)', 'STRING')),
      assign(flag.id, parsePrototypeExpression(g, '{Name} == "Room 2" && {Count} < 5', 'BOOLEAN')),
      {
        kind: 'CONDITIONAL',
        branches: [
          {
            condition: { aliasId: flag.id },
            actions: [
              { kind: 'CONDITIONAL', branches: [{ condition: true, actions: [{ kind: 'CLOSE' }] }] }
            ]
          },
          { condition: true, actions: [{ kind: 'BACK' }] }
        ]
      }
    )
  ).toEqual([{ kind: 'CLOSE' }])
  expect(g.resolveVariableForNode(frame.id, name.id)).toBe('Room 2')
})
