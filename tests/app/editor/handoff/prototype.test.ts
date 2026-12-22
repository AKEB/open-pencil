import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { inspectProperties } from '@/app/editor/handoff/inspect'
import {
  sceneFor,
  smartTween,
  scrollScene,
  externalLink,
  rulesFor
} from '@/app/editor/handoff/playback'
import { clickAt, screens, prototypeIndex } from '@/app/editor/handoff/prototype'

test('player finds visible screens and the closest action at the world position', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const group = graph.createNode('SECTION', page.id, { x: 100, y: 50 })
  const a = graph.createNode('FRAME', group.id, {
    x: 20,
    y: 20,
    width: 400,
    height: 300,
    prototypeClick: 'back'
  })
  const b = graph.createNode('FRAME', page.id, { x: 600 })
  graph.createNode('FRAME', page.id, { visible: false })
  const button = graph.createNode('FRAME', a.id, {
    x: 50,
    y: 50,
    width: 150,
    height: 70,
    prototypeClick: b.id
  })
  graph.createNode('RECTANGLE', button.id, { width: 30, height: 30 })
  expect(screens(graph, page.id).map((f) => f.id)).toEqual([a.id, b.id])
  expect(clickAt(graph, a, 180, 130)).toBe(b.id)
  expect(clickAt(graph, a, 125, 75)).toBe('back')
  graph.updateNode(button.id, { visible: false })
  expect(clickAt(graph, a, 180, 130)).toBe('back')
})

test('Inspect reports relative position and copies layout and a solid colour as CSS', () => {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, { x: 100 })
  const n = graph.createNode('RECTANGLE', frame.id, {
    x: 7,
    width: 55,
    cornerRadius: 6,
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
  })
  const { rows, css } = inspectProperties(graph, n)
  expect(rows).toContainEqual(['X', '7px'])
  expect(css).toContain('width: 55px;')
  expect(css).toContain('border-radius: 6px;')
  expect(css).toContain('background-color: #FF0000;')
})

test('flow order is independent of z-order and incoming links follow visibility and deleted targets', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const a = graph.createNode('FRAME', page.id, { prototypeStart: 'A', prototypePosition: 'X' })
  const b = graph.createNode('FRAME', page.id, { prototypeStart: 'B', prototypePosition: 'C' })
  const button = graph.createNode('FRAME', a.id, { prototypeClick: b.id })
  graph.createNode('RECTANGLE', button.id, { prototypeClick: 'back' })
  const index = () => prototypeIndex(graph, page.id)
  expect(index().flows.map((f) => f.name)).toEqual(['B', 'A'])
  expect(
    index()
      .incoming.get(b.id)
      ?.map((i) => i.source)
  ).toEqual([button.id])
  graph.updateNode(b.id, { visible: false })
  expect(index().broken.map((i) => i.source)).toEqual([button.id])
  graph.deleteNode(b.id)
  expect(index().broken).toHaveLength(1)
  graph.updateNode(button.id, { visible: false })
  expect(index().broken).toHaveLength(0)
})

test('player scrolls a private scene, keeps fixed headers and matches duplicate names by occurrence', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const frames = [0, 1].map((i) => {
    const root = graph.createNode('FRAME', page.id, { height: 300, width: 200 })
    graph.createNode('RECTANGLE', root.id, { name: 'Card', y: 0, prototypeFixed: true })
    graph.createNode('RECTANGLE', root.id, {
      name: 'Card',
      x: 100 * i,
      y: 400,
      height: 80,
      cornerRadius: i * 20
    })
    return root
  })
  const [a, b] = frames
  const copy = sceneFor(graph, page.id)
  const tween = expectDefined(
    smartTween(copy, page.id, expectDefined(copy.getNode(a.id)), expectDefined(copy.getNode(b.id)))
  )
  const middle = tween(0.5)
  expect(middle.getChildren(b.id)[1]).toMatchObject({ x: 50, cornerRadius: 10 })
  expect(scrollScene(copy, expectDefined(copy.getNode(b.id)), 400, 0)).toBe(180)
  expect(copy.getChildren(b.id).map((n) => n.y)).toEqual([0, 220])
  expect(graph.getChildren(b.id).map((n) => n.y)).toEqual([0, 400])
  expect(externalLink(['javascript', 'alert(1)'].join(':'))).toBeUndefined()
  expect(externalLink('https://user:pwd@example.org')).toBeUndefined()
  expect(externalLink('https://example.org')).toBe('https://example.org/')
})

test('variant action inherited from a master only changes the addressed instance', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const set = graph.createNode('COMPONENT_SET', page.id)
  const off = graph.createNode('COMPONENT', set.id)
  const on = graph.createNode('COMPONENT', set.id)
  graph.updateNode(off.id, {
    prototypeRules: [{ trigger: 'ON_CLICK', actions: [{ kind: 'SWAP_STATE', target: on.id }] }]
  })
  const a = expectDefined(graph.createInstance(off.id, page.id))
  const b = expectDefined(graph.createInstance(off.id, page.id))
  const g = sceneFor(graph, page.id)
  expect(rulesFor(g, expectDefined(g.getNode(a.id)))[0].actions[0].target).toBe(on.id)
  g.swapInstanceComponent(a.id, on.id)
  expect(g.getNode(a.id)?.componentId).toBe(on.id)
  expect(g.getNode(b.id)?.componentId).toBe(off.id)
  expect(a.componentId).toBe(off.id)
})

test('T120 | the visitor opens a help page once, no automatic or credential-bearing links', async () => {
  const { openPrototypeLink } = await import('@/app/editor/handoff/playback')
  const seen: string[][] = []
  const open = (...args: string[]) => seen.push(args)
  expect(openPrototypeLink('https://help.example/pay', true, open)).toBe(true)
  expect(openPrototypeLink('https://help.example/pay', false, open)).toBe(false)
  expect(openPrototypeLink('https://user@help.example', true, open)).toBe(false)
  expect(seen).toEqual([['https://help.example/pay', '_blank', 'noopener,noreferrer']])
})
test('T121 | jump directly to the price below the fold while the heading stays visible', async () => {
  const { scrollScene, scrollDistance } = await import('@/app/editor/handoff/playback')
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, {
    y: 52,
    height: 300,
    prototypeScroll: 'VERTICAL'
  })
  const header = g.createNode('TEXT', frame.id, { y: 0, prototypeFixed: true })
  const price = g.createNode('TEXT', frame.id, { y: 680, height: 35 })
  g.createNode('RECTANGLE', frame.id, { y: 1000, height: 80 })
  expect(scrollScene(g, frame, scrollDistance(g, frame, price), 0)).toBe(680)
  expect(price.y).toBe(0)
  expect(header.y).toBe(0)
})
