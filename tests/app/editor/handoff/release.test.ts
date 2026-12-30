import { test, expect } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { copyWarning, diagnosePrototype } from '@/app/editor/handoff/diagnostics'
import { executeLogic } from '@/app/editor/handoff/logic'
import { handoffFeatures } from '@/app/editor/handoff/rollout'
test('production pilots explicitly enable editing and can disable playback and assets separately', () => {
  expect(handoffFeatures({ PROD: true })).toMatchObject({ edit: false, play: true })
  expect(
    handoffFeatures({
      PROD: true,
      VITE_MGLABS_PROTOTYPE_EDIT: 'on',
      VITE_MGLABS_HANDOFF_EXPORT: 'off',
      VITE_MGLABS_PROTOTYPE_PLAY: 'off'
    })
  ).toMatchObject({ edit: true, play: false, assets: false, inspect: true })
})
test('page diagnostics cover hidden sources, opaque records and missing nested references without editing', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const n = g.createNode('FRAME', page, {
    visible: false,
    prototypeRules: [
      {
        trigger: 'ON_CLICK',
        actions: [
          {
            kind: 'CONDITIONAL',
            branches: [
              {
                condition: { aliasId: 'gone' },
                actions: [
                  { kind: 'OVERLAY', target: 'missing' },
                  { kind: 'SET_VARIABLE_MODE', modeId: 'unknown' },
                  { kind: 'URL', url: ['javascript', 'bad'].join(':') }
                ]
              }
            ]
          }
        ]
      }
    ]
  })
  expect(copyWarning(g, 'en')).toBeUndefined()
  n.source = { ...n.source, fig: { ...n.source.fig, rawNodeFields: {} } }
  n.source.fig.rawNodeFields.prototypeInteractions = [
    { event: { interactionType: 'ON_VOICE' }, actions: [{ connectionType: 'BACK' }] }
  ]
  expect(copyWarning(g, 'ru')).toContain('неподдерживаемые')
  expect(copyWarning(g, 'en')).toContain('unsupported')
  const before = structuredClone(n)
  expect(
    diagnosePrototype(g, page)
      .map((d) => d.kind)
      .sort()
  ).toEqual(['mode', 'opaque', 'target', 'url', 'variable'])
  expect(n).toEqual(before)
})
test('one shared budget stops repeated automatic chains and nested actions', () => {
  const g = new SceneGraph()
  const remaining = { remaining: 100 }
  const run = () => [
    ...executeLogic(
      g,
      g.rootId,
      [{ kind: 'CONDITIONAL', branches: [{ condition: true, actions: [{ kind: 'CLOSE' }] }] }],
      () => undefined,
      0,
      remaining
    )
  ]
  for (let i = 0; i < 50; i++) expect(run()).toHaveLength(1)
  expect(run).toThrow(RangeError)
})
