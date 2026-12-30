import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { expectDefined } from '@open-pencil/test-support/assert'

test('instant prototype survives a fresh file and a subsequent patch without dropping the other actions', async () => {
  await initCodec()
  const editor = createEditor()
  const { graph, state } = editor
  const a = graph.createNode('FRAME', state.currentPageId, {
    name: 'Login',
    prototypeStart: 'Authentication',
    status: 'ready-for-dev'
  })
  const b = graph.createNode('FRAME', state.currentPageId, { name: 'Home', prototypeClick: 'back' })
  const c = graph.createNode('FRAME', state.currentPageId, { name: 'Settings' })
  graph.addPage('Other')
  const button = graph.createNode('RECTANGLE', a.id, { name: 'Submit' })
  const untouched = {
    event: { interactionType: 'ON_CLICK' },
    actions: [{ connectionType: 'BACK' }, { connectionType: 'CLOSE' }]
  }
  const annotations = [{ label: 'Padding' }]
  button.source = {
    ...button.source,
    fig: { ...button.source.fig, rawNodeFields: { ...button.source.fig.rawNodeFields } }
  }
  Object.assign(button.source.fig.rawNodeFields, {
    annotations,
    prototypeInteractions: [untouched]
  })
  editor.updateNodeWithUndo(button.id, { prototypeClick: b.id }, 'Link')
  editor.undo.undo()
  expect(button.prototypeClick).toBeNull()
  editor.undo.redo()
  expect(button.prototypeClick).toBe(b.id)
  const first = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  expect(first.getNode(a.id)?.prototypeStart).toBe('Authentication')
  expect(first.getNode(b.id)?.prototypeClick).toBe('back')
  expect(first.getNode(button.id)?.prototypeClick).toBe(b.id)
  first.updateNode(button.id, { prototypeClick: c.id })
  first.updateNode(a.id, { prototypeStart: 'Sign in' })
  const second = await parseFigFile((await exportFigFile(first)).slice().buffer)
  expect(second.getNode(button.id)?.prototypeClick).toBe(c.id)
  expect(second.getNode(a.id)?.prototypeStart).toBe('Sign in')
  expect(second.getNode(a.id)?.status).toBe('ready-for-dev')
  const raw = second.getNode(button.id)?.source.fig.rawNodeFields
  expect(raw?.annotations).toEqual(annotations)
  expect(raw?.prototypeInteractions).toHaveLength(2)
  second.updateNode(button.id, { prototypeClick: null })
  second.updateNode(a.id, { prototypeStart: null })
  const last = await parseFigFile((await exportFigFile(second)).slice().buffer)
  expect(last.getNode(a.id)?.prototypeStart).toBeNull()
  expect(last.getNode(button.id)?.source.fig.rawNodeFields.prototypeInteractions).toEqual([
    untouched
  ])
  editor.dispose()
})

test('a layer from an older client with raw fields only keeps its start and click', async () => {
  await initCodec()
  const editor = createEditor()
  const node = editor.graph.createNode('FRAME', editor.state.currentPageId)
  node.source = {
    ...node.source,
    fig: { ...node.source.fig, rawNodeFields: { ...node.source.fig.rawNodeFields } }
  }
  Object.assign(node.source.fig.rawNodeFields, {
    prototypeStartingPoint: { name: 'Existing', position: '!' },
    prototypeInteractions: [
      { event: { interactionType: 'ON_CLICK' }, actions: [{ connectionType: 'BACK' }] }
    ]
  })
  const graph = await parseFigFile((await exportFigFile(editor.graph)).slice().buffer)
  expect(graph.getNode(node.id)?.prototypeClick).toBe('back')
  expect(graph.getNode(node.id)?.prototypeStart).toBe('Existing')
  editor.dispose()
})

test('retargeting preserves imported IDs, action order, transition and flow positions', async () => {
  await initCodec()
  const editor = createEditor()
  const { graph, state } = editor
  const a = graph.createNode('FRAME', state.currentPageId, {
    prototypeStart: 'Alpha',
    prototypePosition: 'Z'
  })
  const b = graph.createNode('FRAME', state.currentPageId, {
    prototypeStart: 'Beta',
    prototypePosition: 'A'
  })
  const c = graph.createNode('FRAME', state.currentPageId)
  const [sessionID, localID] = b.id.split(':').map(Number)
  const id = { sessionID: 9, localID: 23 }
  const other = { event: { interactionType: 'ON_CLICK' }, actions: [] }
  a.source = {
    ...a.source,
    fig: { ...a.source.fig, rawNodeFields: { ...a.source.fig.rawNodeFields } }
  }
  a.source.fig.rawNodeFields.prototypeInteractions = [
    other,
    {
      id,
      event: { interactionType: 'ON_CLICK' },
      actions: [
        {
          connectionType: 'INTERNAL_NODE',
          transitionNodeID: { sessionID, localID },
          transitionType: 'DISSOLVE'
        }
      ]
    }
  ]
  const first = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  expect(first.getNode(a.id)?.prototypeClick).toBe(b.id)
  first.updateNode(a.id, { prototypeClick: c.id, prototypePosition: 'B' })
  const second = await parseFigFile((await exportFigFile(first)).slice().buffer)
  expect(second.getNode(a.id)).toMatchObject({ prototypePosition: 'B', prototypeClick: c.id })
  expect(second.getNode(b.id)?.prototypePosition).toBe('A')
  expect(second.getNode(a.id)?.source.fig.rawNodeFields.prototypeInteractions).toMatchObject([
    other,
    { id, actions: [{ transitionType: 'DISSOLVE' }] }
  ])
  editor.dispose()
})

test('overlay settings, keyboard, delay, chained actions and smart transitions survive edit and re-export', async () => {
  await initCodec()
  const editor = createEditor()
  const { graph: g, state } = editor
  const a = g.createNode('FRAME', state.currentPageId)
  const b = g.createNode('FRAME', state.currentPageId, {
    prototypeOverlay: { anchor: 'BOTTOM_CENTER', outside: true, dim: 0.5 }
  })
  const button = g.createNode('RECTANGLE', a.id, {
    prototypeFixed: true,
    prototypeClick: b.id,
    prototypeMotion: { motion: 'SMART_ANIMATE', duration: 425, easing: 'LINEAR' },
    prototypeRules: [
      {
        trigger: 'ON_KEY_DOWN',
        key: 75,
        actions: [{ kind: 'OVERLAY', target: b.id, motion: 'PUSH_FROM_LEFT', duration: 230 }]
      },
      { trigger: 'AFTER_TIMEOUT', delay: 520, actions: [{ kind: 'CLOSE' }, { kind: 'BACK' }] }
    ]
  })
  const opaque = {
    event: { interactionType: 'ON_VOICE', voiceEventPhrase: 'hello' },
    actions: [{ connectionType: 'CLOSE' }]
  }
  button.source = {
    ...button.source,
    fig: { ...button.source.fig, rawNodeFields: { ...button.source.fig.rawNodeFields } }
  }
  button.source.fig.rawNodeFields.prototypeInteractions = [opaque]
  const read = async (graph: typeof g) => parseFigFile((await exportFigFile(graph)).slice().buffer)
  const first = await read(g)
  expect(first.getNode(b.id)?.prototypeOverlay).toEqual(b.prototypeOverlay)
  const n = expectDefined(first.getNode(button.id))
  expect(n.prototypeMotion).toEqual(button.prototypeMotion)
  expect(n.prototypeFixed).toBe(true)
  expect(n.prototypeRules).toMatchObject(button.prototypeRules)
  first.updateNode(n.id, { prototypeRules: [{ ...n.prototypeRules[1], delay: 770 }] })
  const next = expectDefined((await read(first)).getNode(n.id))
  expect(next.prototypeRules).toHaveLength(1)
  expect(next.prototypeRules[0].delay).toBe(770)
  expect(next.prototypeClick).toBe(b.id)
  expect(next.source.fig.rawNodeFields.prototypeInteractions).toContainEqual(opaque)
  editor.dispose()
})

test('prototype expressions, branches and modes keep their references through two saves', async () => {
  await initCodec()
  const editor = createEditor()
  const { graph: g, state } = editor
  const collection = g.createCollection('Session')
  const count = g.createVariable('Count', 'FLOAT', collection.id, 0)
  const b = g.createNode('FRAME', state.currentPageId)
  const a = g.createNode('FRAME', state.currentPageId, {
    prototypeRules: [
      {
        trigger: 'ON_CLICK',
        actions: [
          {
            kind: 'SET_VARIABLE',
            variableId: count.id,
            value: { operator: 'add', operands: [{ aliasId: count.id }, 1] }
          },
          {
            kind: 'CONDITIONAL',
            branches: [
              {
                condition: { operator: 'greater', operands: [{ aliasId: count.id }, 1] },
                actions: [{ kind: 'NAVIGATE', target: b.id }]
              },
              { condition: false, actions: [{ kind: 'BACK' }] },
              {
                actions: [
                  {
                    kind: 'SET_VARIABLE_MODE',
                    collectionId: collection.id,
                    modeId: collection.defaultModeId
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  })
  const read = async (graph: typeof g) => parseFigFile((await exportFigFile(graph)).slice().buffer)
  const one = await read(g)
  const id = expectDefined([...one.variables.values()].find((v) => v.name === 'Count')).id
  const actions = expectDefined(one.getNode(a.id)).prototypeRules[0].actions
  expect(actions[0]).toMatchObject({
    kind: 'SET_VARIABLE',
    variableId: id,
    value: { operator: 'add', operands: [{ aliasId: id }, 1] }
  })
  expect(actions[1].branches?.[0].actions[0].target).toBe(b.id)
  expect(actions[1].branches?.[1].condition).toBe(false)
  const set = expectDefined(
    one.variableCollections.get(expectDefined(one.variables.get(id)).collectionId)
  )
  expect(actions[1].branches?.[2].actions[0]).toMatchObject({
    collectionId: set.id,
    modeId: set.defaultModeId
  })
  one.updateNode(a.id, {
    prototypeRules: [{ trigger: 'ON_CLICK', actions: [{ ...actions[0], value: 7 }, actions[1]] }]
  })
  const two = await read(one)
  expect(expectDefined(two.getNode(a.id)).prototypeRules[0].actions[0].value).toBe(7)
  editor.dispose()
})

test('deleting a rule or an action preserves opaque neighbors, keyboard modifiers and nested fields', async () => {
  await initCodec()
  const editor = createEditor()
  const { graph: g, state } = editor
  const node = g.createNode('FRAME', state.currentPageId)
  const opaque = {
    id: { sessionID: 7, localID: 3 },
    event: { interactionType: 'ON_VOICE', voiceEventPhrase: 'Go' },
    actions: [{ connectionType: 'CLOSE' }]
  }
  const event = {
    interactionType: 'ON_KEY_DOWN',
    keyTrigger: { triggerDevice: 'KEYBOARD', keyCodes: [17, 65] }
  }
  const condition = { dataType: 'BOOLEAN', resolvedDataType: 'BOOLEAN', value: { boolValue: true } }
  const kept = {
    connectionType: 'URL',
    connectionURL: 'https://example.org/a',
    openUrlInNewTab: true,
    simpleLink: true
  }
  const last = { connectionType: 'CLOSE', transitionResetVideoPosition: true }
  const id = { sessionID: 7, localID: 4 }
  node.source = {
    ...node.source,
    fig: { ...node.source.fig, rawNodeFields: { ...node.source.fig.rawNodeFields } }
  }
  node.source.fig.rawNodeFields.prototypeInteractions = [
    { event: { interactionType: 'DRAG' }, actions: [{ connectionType: 'BACK' }] },
    opaque,
    {
      id,
      event,
      actions: [
        {
          connectionType: 'URL',
          connectionURL: 'https://example.org/first',
          openUrlInNewTab: false
        },
        {
          connectionType: 'CONDITIONAL',
          transitionResetInteractiveComponents: true,
          conditionalActions: [{ condition, actions: [kept, last] }]
        }
      ]
    }
  ]
  const save = async (graph: typeof g) => parseFigFile((await exportFigFile(graph)).slice().buffer)
  const first = await save(g)
  const r = expectDefined(first.getNode(node.id)).prototypeRules[1]
  const rule = structuredClone(r)
  rule.actions.shift()
  expectDefined(rule.actions[0].branches)[0].actions[0].url = 'https://example.org/b'
  first.updateNode(node.id, { prototypeRules: [rule] })
  const second = await save(first)
  const third = await save(second)
  for (const reopened of [second, third]) {
    const raw = expectDefined(reopened.getNode(node.id)).source.fig.rawNodeFields
      .prototypeInteractions
    expect(raw).toEqual([
      opaque,
      {
        id,
        event,
        actions: [
          {
            connectionType: 'CONDITIONAL',
            transitionResetInteractiveComponents: true,
            conditionalActions: [
              { condition, actions: [{ ...kept, connectionURL: 'https://example.org/b' }, last] }
            ]
          }
        ]
      }
    ])
  }
  editor.dispose()
})

test('B43 · changing a neighbouring card twice preserves a voice shortcut and annotation', async () => {
  await initCodec()
  let graph = createEditor().graph
  const page = graph.getPages()[0]
  const card = graph.createNode('FRAME', page.id)
  const other = graph.createNode('FRAME', page.id)
  const metadata = {
    prototypeInteractions: [
      {
        event: { interactionType: 'ON_VOICE', voiceEventPhrase: 'Cancel payment' },
        actions: [{ connectionType: 'CLOSE' }]
      }
    ],
    annotations: [{ label: 'Keep for accessibility' }]
  }
  card.source = {
    ...card.source,
    fig: { ...card.source.fig, rawNodeFields: { ...card.source.fig.rawNodeFields } }
  }
  Object.assign(card.source.fig.rawNodeFields, structuredClone(metadata))
  for (const name of ['Review', 'Pay']) {
    graph.updateNode(other.id, { name })
    graph = await parseFigFile((await exportFigFile(graph)).slice().buffer)
    expect(graph.getNode(other.id)?.name).toBe(name)
    expect(graph.getNode(card.id)?.source.fig.rawNodeFields).toMatchObject(metadata)
  }
})

test('B78 · one hundred saves while revising a price preserve the checkout route', async () => {
  await initCodec()
  const editor = createEditor()
  let graph = editor.graph
  const page = graph.getPages()[0].id
  const pay = graph.createNode('FRAME', page, { name: 'Pay' })
  const cart = graph.createNode('FRAME', page, { name: 'Cart', prototypeClick: pay.id })
  const price = graph.createNode('TEXT', cart.id, { text: '0' })
  for (let i = 1; i <= 100; i++) {
    graph.updateNode(price.id, { text: String(i) })
    graph = await parseFigFile((await exportFigFile(graph)).slice().buffer)
    expect(graph.getNode(cart.id)?.prototypeClick).toBe(pay.id)
    expect(graph.getNode(price.id)?.text).toBe(String(i))
    expect(graph.getNode(pay.id)?.name).toBe('Pay')
  }
  editor.dispose()
}, 60000)

test('checkout keeps both routes to the same receipt, variant names and annotated spacing after adjacent edits', async () => {
  await initCodec()
  const { graph: g, state } = createEditor()
  const page = state.currentPageId
  const receipt = g.createNode('FRAME', page, { name: 'Receipt' })
  const other = g.createNode('FRAME', page, { name: 'Neighbour' })
  const card = g.createNode('FRAME', page, {
    name: 'Purchase',
    clipsContent: true,
    prototypeRules: [
      { trigger: 'ON_CLICK', actions: [{ kind: 'NAVIGATE', target: receipt.id }] },
      { trigger: 'AFTER_TIMEOUT', delay: 800, actions: [{ kind: 'NAVIGATE', target: receipt.id }] },
      {
        trigger: 'ON_KEY_DOWN',
        key: 65,
        actions: [
          {
            kind: 'CONDITIONAL',
            branches: [
              { condition: true, actions: [{ kind: 'NAVIGATE', target: receipt.id }] },
              { actions: [{ kind: 'BACK' }] }
            ]
          }
        ]
      }
    ]
  })
  const set = g.createNode('COMPONENT_SET', page, { name: 'Button' })
  for (const name of ['Size=S', 'Size=L']) g.createNode('COMPONENT', set.id, { name })
  const annotations = [
    { label: 'Spacing', categoryId: { sessionID: 9, localID: 4 }, properties: [{ type: 'WIDTH' }] }
  ]
  card.source = {
    ...card.source,
    fig: { ...card.source.fig, rawNodeFields: { ...card.source.fig.rawNodeFields } }
  }
  card.source.fig.rawNodeFields.annotations = annotations
  let graph = g
  for (let i = 0; i < 3; i++) {
    if (i) graph.updateNode(other.id, { name: 'Changed ' + i })
    graph = await parseFigFile((await exportFigFile(graph)).slice().buffer)
    const restored = expectDefined(graph.getNode(card.id))
    expect(restored.source.fig.rawNodeFields.annotations).toMatchObject(annotations)
    expect(restored.prototypeClick).toBe(receipt.id)
    expect(restored.prototypeRules).toMatchObject(card.prototypeRules.slice(1))
    const reopened = graph
    expect(reopened.getNode(set.id)?.childIds.map((id) => reopened.getNode(id)?.name)).toEqual([
      'Size=S',
      'Size=L'
    ])
    expect(graph.getNode(other.id)?.name).toBe(i ? 'Changed ' + i : 'Neighbour')
  }
})

test('The chosen scrolling axis and custom annotation category survive reopening and switching axes', async () => {
  await initCodec()
  const editor = createEditor()
  const frame = editor.graph.createNode('FRAME', editor.state.currentPageId, {
    prototypeScroll: 'HORIZONTAL',
    clipsContent: true
  })
  const category = {
    id: { sessionID: 5, localID: 7 },
    custom: { label: 'Checkout rules', color: 'TEAL' }
  }
  frame.source = {
    ...frame.source,
    fig: { ...frame.source.fig, rawNodeFields: { ...frame.source.fig.rawNodeFields } }
  }
  frame.source.fig.rawNodeFields.annotationCategories = { version: 1, items: [category] }
  let graph = await parseFigFile((await exportFigFile(editor.graph)).slice().buffer)
  expect(graph.getNode(frame.id)?.prototypeScroll).toBe('HORIZONTAL')
  for (const direction of ['BOTH', 'NONE', 'VERTICAL', null] as const) {
    graph.updateNode(frame.id, { prototypeScroll: direction })
    graph = await parseFigFile((await exportFigFile(graph)).slice().buffer)
    expect(graph.getNode(frame.id)?.prototypeScroll).toBe(direction)
    expect(graph.getNode(frame.id)?.source.fig.rawNodeFields.annotationCategories).toMatchObject({
      items: [category]
    })
  }
})

test('press, release and gamepad confirm remain distinct from keyboard shortcuts across two saves', async () => {
  await initCodec()
  const { graph, state } = createEditor()
  const start = graph.createNode('FRAME', state.currentPageId)
  const end = graph.createNode('FRAME', state.currentPageId)
  const events = ['MOUSE_DOWN', 'MOUSE_UP', 'GAMEPAD_BUTTON', 'ON_KEY_DOWN']
  graph.updateNode(start.id, {
    prototypeRules: events.map((trigger) => ({
      trigger,
      key: 0,
      actions: [{ kind: 'NAVIGATE', target: end.id }]
    }))
  })
  const first = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const original = expectDefined(first.getNode(start.id))
  expect(original.prototypeRules.map((r) => r.trigger)).toEqual(events)
  first.updateNode(start.id, {
    prototypeRules: original.prototypeRules.map((r) =>
      r.trigger === 'GAMEPAD_BUTTON' ? { ...r, key: 3 } : r
    )
  })
  const final = await parseFigFile((await exportFigFile(first)).slice().buffer)
  const result = expectDefined(final.getNode(start.id)).prototypeRules
  expect(result.map((r) => r.trigger)).toEqual(events)
  expect(result[2].key).toBe(3)
  expect(result[3].key).toBe(0)
})

test('shopper transitions keep custom cubic controls and spring parameters after reopening a design', async () => {
  await initCodec()
  const { graph, state } = createEditor()
  const review = graph.createNode('FRAME', state.currentPageId)
  const cart = graph.createNode('FRAME', state.currentPageId, {
    prototypeClick: review.id,
    prototypeMotion: {
      motion: 'PUSH_FROM_RIGHT',
      duration: 550,
      easing: 'CUSTOM_CUBIC',
      easingFunction: [0.25, 0, 0.75, 1]
    },
    prototypeRules: [
      {
        trigger: 'MOUSE_UP',
        actions: [
          {
            kind: 'NAVIGATE',
            target: review.id,
            motion: 'SMART_ANIMATE',
            duration: 900,
            easing: 'CUSTOM_SPRING',
            easingFunction: [160, 20, 1]
          }
        ]
      }
    ]
  })
  const reopened = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const result = expectDefined(reopened.getNode(cart.id))
  expect(result.prototypeMotion?.easingFunction).toEqual([0.25, 0, 0.75, 1])
  expect(result.prototypeRules[0].actions[0].easingFunction).toEqual([160, 20, 1])
})

test('T125 | a cart keeps manual overlay coordinates after a second .fig save', async () => {
  await initCodec()
  const editor = createEditor()
  try {
    const frame = editor.graph.createNode('FRAME', editor.state.currentPageId, {
      prototypeOverlay: { anchor: 'MANUAL', position: { x: 20, y: 36 }, outside: true, dim: 0.5 }
    })
    const read = async (graph: typeof editor.graph) =>
      parseFigFile((await exportFigFile(graph)).slice().buffer)
    const one = await read(editor.graph)
    expect(one.getNode(frame.id)?.prototypeOverlay).toEqual(frame.prototypeOverlay)
    one.updateNode(frame.id, {
      prototypeOverlay: { anchor: 'MANUAL', position: { x: 47, y: 92 }, outside: false, dim: 0.5 }
    })
    expect((await read(one)).getNode(frame.id)?.prototypeOverlay).toEqual(
      one.getNode(frame.id)?.prototypeOverlay
    )
  } finally {
    editor.dispose()
  }
})
