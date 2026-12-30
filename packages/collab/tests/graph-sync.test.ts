import { describe, expect, test } from 'bun:test'

import {
  createYjsGraphSync,
  openCollabRoom,
  registerYjsObservers,
  type CollabEditor,
  type RoomEditor
} from '#collab/index'
import * as Y from 'yjs'

import { SceneGraph } from '@open-pencil/scene-graph'
import {
  createSlide,
  createSlideGrid,
  createSlideRow,
  defaultLayerAnimation,
  type SlideSettings
} from '@open-pencil/scene-graph/slides'
import { easingPreset } from '@open-pencil/scene-graph/variables'
import { expectDefined } from '@open-pencil/test-support/assert'
import { createMemoryRooms } from '@open-pencil/test-support/collab/memory-transport'

/** An editor with nothing to redraw and no edits of its own, as a server reading a room has. */
function headlessEditor(graph: SceneGraph): CollabEditor {
  return {
    graph,
    isReadOnly: () => true,
    onEditorEvent: () => () => undefined,
    requestRender: () => undefined,
    refreshVariables: () => undefined,
    refreshDocumentSettings: () => undefined
  }
}

function graphSync(ydoc: Y.Doc, editor: CollabEditor) {
  return createYjsGraphSync({
    getEditor: () => editor,
    getYdoc: () => ydoc,
    getYnodes: () => ydoc.getMap('nodes'),
    getYimages: () => ydoc.getMap('images'),
    setSuppressYjsEvents: () => undefined
  })
}

/** What a guest's graph holds once it reads a room as a relay stores it. */
function readRoom(room: Y.Doc): SceneGraph {
  const ydoc = new Y.Doc()
  const graph = new SceneGraph()
  const editor = headlessEditor(graph)
  const sync = graphSync(ydoc, editor)
  registerYjsObservers({
    editor,
    ynodes: ydoc.getMap<Y.Map<unknown>>('nodes'),
    yimages: ydoc.getMap('images'),
    getSuppressYjsEvents: () => false,
    setSuppressGraphSync: () => undefined,
    applyYjsToGraph: sync.applyYjsToGraph
  })
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(room))
  return graph
}

describe('room document to graph', () => {
  test('carries slides with their notes and transitions, and their layers with animations', () => {
    const source = new SceneGraph()
    const row = createSlideRow(source, createSlideGrid(source, source.getPages()[0].id).id)
    const slide = createSlide(source, row.id)
    const settings = {
      skipped: true,
      notes: 'Say hello',
      transition: {
        style: 'DISSOLVE',
        duration: 0.5,
        easing: easingPreset('SPRING_PRESET_ONE'),
        timing: { type: 'AFTER_DELAY', delay: 2 }
      }
    } satisfies SlideSettings
    source.updateNode(slide.id, { slide: settings })
    const title = source.createNode('TEXT', slide.id, { animation: defaultLayerAnimation(0) })
    const room = new Y.Doc()
    graphSync(room, headlessEditor(source)).syncAllNodesToYjs()

    const graph = readRoom(room)
    expect(graph.getNode(slide.id)).toMatchObject({
      type: 'SLIDE',
      parentId: row.id,
      slide: settings
    })
    expect(graph.getNode(title.id)?.animation).toEqual(defaultLayerAnimation(0))
  })

  test('reads a room saved as a Yjs update into a graph without an editor', () => {
    const source = new SceneGraph()
    const page = source.addPage('Cover')
    const frame = source.createNode('FRAME', page.id, { name: 'Hero', width: 320, height: 200 })
    source.createNode('RECTANGLE', frame.id, { name: 'Badge', x: 12, y: 8 })
    const room = new Y.Doc()
    graphSync(room, headlessEditor(source)).syncAllNodesToYjs()

    // What a relay stores, read back by something that never saw the editor.
    const graph = readRoom(room)

    const cover = graph.getPages().find((candidate) => candidate.name === 'Cover')
    expect(cover?.id).toBe(page.id)
    const hero = graph.getNode(frame.id)
    expect(hero).toMatchObject({ name: 'Hero', width: 320, height: 200, parentId: page.id })
    expect(graph.getChildren(frame.id).map((child) => child.name)).toEqual(['Badge'])
  })
})

test('offline edits to the flow start and click on the same frame merge on reconnect', () => {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id)
  const a = new Y.Doc()
  graphSync(a, headlessEditor(graph)).syncAllNodesToYjs()
  const b = new Y.Doc()
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  const peer = readRoom(b)
  graph.updateNode(frame.id, { prototypeStart: 'Demo', prototypePosition: 'V' })
  const prototypeRules = [
    { trigger: 'AFTER_TIMEOUT', delay: 850, actions: [{ kind: 'CLOSE' }, { kind: 'BACK' }] }
  ]
  peer.updateNode(frame.id, { prototypeClick: 'back', prototypeRules })
  graphSync(a, headlessEditor(graph)).syncAllNodesToYjs()
  graphSync(b, headlessEditor(peer)).syncAllNodesToYjs()
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  for (const room of [a, b])
    expect(readRoom(room).getNode(frame.id)).toMatchObject({
      prototypeStart: 'Demo',
      prototypePosition: 'V',
      prototypeRules,
      prototypeClick: 'back'
    })
})

test('reconnecting a lagging peer and replaying the old snapshot cannot revive deleted logic', () => {
  const g = new SceneGraph()
  const page = g.getPages()[0]
  const layer = g.createNode('FRAME', page.id, {
    prototypeRules: [
      {
        trigger: 'ON_CLICK',
        actions: [
          { kind: 'CONDITIONAL', branches: [{ condition: true, actions: [{ kind: 'CLOSE' }] }] }
        ]
      }
    ]
  })
  const a = new Y.Doc(),
    b = new Y.Doc()
  graphSync(a, headlessEditor(g)).syncAllNodesToYjs()
  const before = Y.encodeStateAsUpdate(a)
  Y.applyUpdate(b, before)
  const peer = readRoom(b)
  expect(peer.getNode(layer.id)?.prototypeRules).toEqual(layer.prototypeRules)
  peer.updateNode(layer.id, { name: 'Peer edit' })
  g.updateNode(layer.id, { prototypeRules: [] })
  graphSync(a, headlessEditor(g)).syncAllNodesToYjs()
  graphSync(b, headlessEditor(peer)).syncAllNodesToYjs()
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  for (const room of [a, b]) {
    const restarted = new Y.Doc()
    Y.applyUpdate(restarted, Y.encodeStateAsUpdate(room))
    Y.applyUpdate(restarted, before)
    expect(readRoom(restarted).getNode(layer.id)).toMatchObject({
      name: 'Peer edit',
      prototypeRules: []
    })
  }
  const rollback = new Y.Doc()
  Y.applyUpdate(rollback, before)
  expect(readRoom(rollback).getNode(layer.id)?.prototypeRules[0].actions[0].kind).toBe(
    'CONDITIONAL'
  )
})

test('concurrent first interactions, independent edits and deletion converge after restart', () => {
  const g = new SceneGraph()
  const id = g.createNode('FRAME', g.getPages()[0].id).id
  const a = new Y.Doc(),
    b = new Y.Doc()
  const send = (doc: Y.Doc, graph: SceneGraph) =>
    graphSync(doc, headlessEditor(graph)).syncAllNodesToYjs()
  send(a, g)
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  function merge() {
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    const rules = expectDefined(readRoom(a).getNode(id)).prototypeRules
    expect(expectDefined(readRoom(b).getNode(id)).prototypeRules).toEqual(rules)
    return rules
  }
  for (const [doc, trigger] of [
    [a, 'ON_CLICK'],
    [b, 'ON_KEY_DOWN']
  ] as const) {
    const graph = readRoom(doc)
    graph.updateNode(id, {
      prototypeRules: [{ ruleId: trigger, trigger, actions: [{ kind: 'BACK' }] }]
    })
    send(doc, graph)
  }
  const both = merge()
  expect(both.map((r) => r.trigger).sort()).toEqual(['ON_CLICK', 'ON_KEY_DOWN'])
  for (const [doc, i] of [
    [a, 0],
    [b, 1]
  ] as const) {
    const graph = readRoom(doc)
    graph.updateNode(id, {
      prototypeRules: both.map((r, j) => (j === i ? { ...r, delay: 100 + i } : r))
    })
    send(doc, graph)
  }
  const edited = merge()
  expect(edited.map((r) => r.delay)).toEqual([100, 101])
  const before = Y.encodeStateAsUpdate(b)
  for (const doc of [a, b]) {
    const graph = readRoom(doc)
    graph.updateNode(id, {
      prototypeRules: doc === a ? [edited[1]] : [{ ...edited[0], delay: 999 }, edited[1]]
    })
    send(doc, graph)
  }
  expect(merge()).toEqual([edited[1]])
  Y.applyUpdate(a, before)
  expect(merge()).toEqual([edited[1]])
})

test('a baseline and a documentation link added offline on one frame both survive', () => {
  const g = new SceneGraph()
  const f = g.createNode('FRAME', g.getPages()[0].id)
  const a = new Y.Doc(),
    b = new Y.Doc()
  graphSync(a, headlessEditor(g)).syncAllNodesToYjs()
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  for (const [doc, key] of [
    [a, 'links'],
    [b, 'baseline']
  ] as const) {
    const graph = readRoom(doc)
    graph.updateNode(f.id, { pluginData: [{ key, pluginId: 'mglabs-handoff', value: 'test' }] })
    graphSync(doc, headlessEditor(graph)).syncAllNodesToYjs()
  }
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  for (const doc of [a, b])
    expect(
      readRoom(doc)
        .getNode(f.id)
        ?.pluginData.map((p) => p.key)
        .sort()
    ).toEqual(['baseline', 'links'])
})

test('offline notes on the same layer merge, deleting one keeps edits to another', () => {
  const g = new SceneGraph()
  const f = g.createNode('FRAME', g.getPages()[0].id)
  const a = new Y.Doc(),
    b = new Y.Doc()
  graphSync(a, headlessEditor(g)).syncAllNodesToYjs()
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  function send(doc: Y.Doc, key: string, value: string | null) {
    const graph = readRoom(doc)
    const data = graph.getNode(f.id)?.pluginData.filter((p) => p.key !== key) ?? []
    if (value) data.push({ pluginId: 'mglabs-handoff', key, value })
    graph.updateNode(f.id, { pluginData: data })
    graphSync(doc, headlessEditor(graph)).syncAllNodesToYjs()
  }
  function merge() {
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    return readRoom(b)
      .getNode(f.id)
      ?.pluginData.map((p) => p.value)
  }
  send(a, 'note:a', 'first')
  send(b, 'note:b', 'second')
  expect(merge()).toEqual(['first', 'second'])
  send(a, 'note:a', null)
  send(b, 'note:b', 'edited')
  expect(merge()).toEqual(['edited'])
})

test('B40 · an offline designer updates a price while a reviewer redirects checkout, then a third person joins', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const cart = graph.createNode('FRAME', page, { name: 'Cart' })
  const price = graph.createNode('TEXT', cart.id, { text: '$18' })
  const pay = graph.createNode('FRAME', page, { name: 'Payment' })
  const a = new Y.Doc(),
    b = new Y.Doc(),
    late = new Y.Doc()
  graphSync(a, headlessEditor(graph)).syncAllNodesToYjs()
  const initial = Y.encodeStateAsUpdate(a)
  Y.applyUpdate(b, initial)
  const peer = readRoom(b)
  const base = Y.encodeStateVector(a)
  graph.updateNode(price.id, { text: '$24' })
  peer.updateNode(cart.id, { prototypeClick: pay.id })
  graphSync(a, headlessEditor(graph)).syncAllNodesToYjs()
  graphSync(b, headlessEditor(peer)).syncAllNodesToYjs()
  const priceEdit = Y.encodeStateAsUpdate(a, base),
    routeEdit = Y.encodeStateAsUpdate(b, base)
  Y.applyUpdate(a, routeEdit)
  Y.applyUpdate(b, priceEdit)
  Y.applyUpdate(late, Y.encodeStateAsUpdate(b))
  for (const doc of [a, b, late]) {
    Y.applyUpdate(doc, initial)
    Y.applyUpdate(doc, routeEdit)
    const view = readRoom(doc)
    expect(view.getNode(price.id)?.text).toBe('$24')
    expect(view.getNode(cart.id)?.prototypeClick).toBe(pay.id)
    expect(view.getChildren(cart.id).map((n) => n.id)).toEqual([price.id])
    doc.destroy()
  }
})

for (const count of [5, 20]) {
  test(
    'B47–48 · ' +
      count +
      ' offline authors edit individual lines and the same order status, then reconnect out of order',
    () => {
      const original = new SceneGraph()
      const order = original.createNode('FRAME', original.getPages()[0].id, { name: 'Order' })
      const lines = Array.from(
        { length: count },
        () => original.createNode('TEXT', order.id, { text: 'pending' }).id
      )
      const source = new Y.Doc()
      graphSync(source, headlessEditor(original)).syncAllNodesToYjs()
      const seed = Y.encodeStateAsUpdate(source)
      const vector = Y.encodeStateVector(source)
      const clients = lines.map(() => new Y.Doc())
      const changes = clients.map((client, i) => {
        Y.applyUpdate(client, seed)
        const local = readRoom(client)
        local.updateNode(lines[i], { text: 'paid ' + i })
        local.updateNode(order.id, { name: 'approved by ' + i })
        graphSync(client, headlessEditor(local)).syncAllNodesToYjs()
        return Y.encodeStateAsUpdate(client, vector)
      })
      const results = new Set<string>()
      for (const [i, client] of clients.entries()) {
        for (const update of i % 2 ? changes : changes.toReversed()) Y.applyUpdate(client, update)
        Y.applyUpdate(client, seed)
        Y.applyUpdate(client, changes[0])
        const view = readRoom(client)
        expect(view.getChildren(order.id).map((n) => n.id)).toEqual(lines)
        expect(lines.map((id) => view.getNode(id)?.text)).toEqual(
          lines.map((_, index) => 'paid ' + index)
        )
        const status = view.getNode(order.id)?.name ?? ''
        expect(status).toMatch(/^approved by \d+$/)
        results.add(status)
        client.destroy()
      }
      expect(results.size).toBe(1)
      source.destroy()
    }
  )
}

/**
 * An editor of a file with a page whose one layer, `Brand`, loads only when asked, as a `.fig`
 * opened in the app keeps its pages. Every copy names the file's layers alike; layers added in a
 * copy take IDs the file never has.
 */
function fileEditor(): RoomEditor & { loads: string[] } {
  let next = 0
  const graph = new SceneGraph(() => `0:${++next}`)
  const [cover] = graph.getPages()
  graph.createNode('RECTANGLE', cover.id, { name: 'Title' })
  const internal = graph.createNode('CANVAS', graph.rootId, {
    name: 'Internal',
    internalOnly: true
  })
  const brandId = `0:${++next}`
  const pending = new Set([internal.id])
  const handlers = new Map<string, Set<(...args: never[]) => void>>()
  const emit = (event: string, ...args: unknown[]) => {
    for (const handler of handlers.get(event) ?? []) Reflect.apply(handler, undefined, args)
  }
  graph.onNodeEvents({
    created: (...args) => emit('node:created', ...args),
    updated: (...args) => emit('node:updated', ...args),
    deleted: (...args) => emit('node:deleted', ...args),
    reparented: (...args) => emit('node:reparented', ...args),
    reordered: (...args) => emit('node:reordered', ...args)
  })
  const loads: string[] = []
  return {
    graph,
    loads,
    isReadOnly: () => false,
    onEditorEvent(event: string, handler: (...args: never[]) => void) {
      const set = handlers.get(event) ?? new Set()
      handlers.set(event, set)
      set.add(handler)
      return () => set.delete(handler)
    },
    requestRender: () => undefined,
    refreshVariables: () => undefined,
    refreshDocumentSettings: () => undefined,
    isPagePending: (pageId) => pending.has(pageId),
    isLayerPending: (nodeId) => nodeId === brandId && !graph.getNode(nodeId),
    async loadPage(pageId) {
      loads.push(pageId)
      emit('page:loading', pageId)
      graph.applyImportedStateDuring(() =>
        graph.createNodeWithId(brandId, 'RECTANGLE', internal.id, { name: 'Brand' })
      )
      pending.delete(pageId)
      emit('page:loaded', pageId)
    },
    adoptChanges: (apply) => apply(),
    currentPageId: cover.id,
    switchPage: async () => undefined,
    documentName: 'Kit',
    setDocumentName: () => undefined,
    onDocumentRenamed: () => () => undefined
  }
}

function internalPage(editor: RoomEditor): string {
  const internal = editor.graph.getPages(true).find((page) => page.internalOnly)
  if (!internal) throw new Error('Expected the internal page')
  return internal.id
}

function internalLayers(editor: RoomEditor): string[] {
  return editor.graph
    .getChildren(internalPage(editor))
    .map((layer) => layer.name)
    .toSorted()
}

type FileEditor = ReturnType<typeof fileEditor>

/** Two editors of the file in one room, the first sharing it. */
async function inRoom(
  run: (first: FileEditor, second: FileEditor, settle: () => Promise<void>) => Promise<void>
) {
  const rooms = createMemoryRooms()
  const first = fileEditor()
  const second = fileEditor()
  const [sharer, joiner] = [first, second].map((editor) =>
    openCollabRoom({ roomId: 'room', editor, joinRoom: rooms.join, holdsDocument: true })
  )
  try {
    sharer.shareDocument()
    await rooms.settle()
    await run(first, second, rooms.settle)
  } finally {
    sharer.dispose()
    joiner.dispose()
  }
}

describe('room layers on a page the editor has not loaded', () => {
  test('join at once when the file does not have them', async () => {
    await inRoom(async (first, second, settle) => {
      first.graph.createNode('RECTANGLE', internalPage(first), { name: 'Accent' })
      await settle()

      expect(second.loads).toEqual([])
      expect(internalLayers(second)).toEqual(['Accent'])
    })
  })

  test('wait for the page, which loads once a peer changes them', async () => {
    await inRoom(async (first, second, settle) => {
      const internal = internalPage(first)
      await first.loadPage?.(internal)
      await settle()
      // The first peer's load put the file's layer in the room as the file has it.
      expect(second.loads).toEqual([])
      expect(internalLayers(second)).toEqual([])

      const [brand] = first.graph.getChildren(internal)
      first.graph.updateNode(brand.id, { name: 'Primary' })
      await settle()
      first.graph.updateNode(brand.id, { opacity: 0.5 })
      await settle()
      expect(second.loads).toEqual([internal])
      expect(internalLayers(second)).toEqual(['Primary'])
    })
  })
})
