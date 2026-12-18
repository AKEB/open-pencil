import { test, expect } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { notes } from '@/app/editor/handoff/annotations'
import { linkedCode } from '@/app/editor/handoff/mapping'
import { nativeCode } from '@/app/editor/handoff/native'
import { pixelDiff, layerDifferences } from '@/app/editor/handoff/pixels'
import { rulesFor } from '@/app/editor/handoff/playback'
import { scrollDistance, scrollScene, smartTween, sceneFor } from '@/app/editor/handoff/playback'
import { retargetRules } from '@/app/editor/handoff/prototype'

test('a moving knob still takes the short rotation path when a label appears', () => {
  const g = new SceneGraph()
  const frames = [0, 1].map((i) => {
    const frame = g.createNode('FRAME', g.getPages()[0].id)
    g.createNode('RECTANGLE', frame.id, { name: 'knob', x: 100 * i, rotation: i ? 10 : 350 })
    return frame
  })
  g.createNode('TEXT', frames[1].id, { name: 'new' })
  const middle = smartTween(g, g.getPages()[0].id, frames[0], frames[1])!(0.5)
  const [knob, label] = middle.getChildren(frames[1].id)
  expect(knob.x).toBe(50)
  expect(knob.rotation % 360).toBe(0)
  expect(label.opacity).toBe(0.5)
})
test('component values cannot break out of a binding, malformed imports and expressions are refused', () => {
  const values = new Map([['caption', '\' </script> & "']])
  const mapping = { version: 1, from: '@shop/ui', name: 'Button', props: { label: 'caption' } }
  for (const vue of [true, false]) {
    const code = linkedCode(JSON.stringify(mapping), values, vue)
    expect(code).toContain('\\u003c/script\\u003e')
    expect(
      linkedCode(JSON.stringify({ ...mapping, from: '";alert(1)' }), values, vue)
    ).toBeUndefined()
    expect(
      linkedCode(JSON.stringify({ ...mapping, props: { onClick: 'caption' } }), values, vue)
    ).toBeUndefined()
  }
})
test('identical screenshots, small noise, shifted stripes and changed colors are distinguishable', () => {
  const black = [0, 0, 0, 255],
    red = [255, 0, 0, 255],
    white = [255, 255, 255, 255]
  const design = new Uint8ClampedArray([...black, ...white, ...black])
  expect(pixelDiff(design, design, 3, 0)).toMatchObject({ changed: 0, shifted: 0 })
  expect(
    pixelDiff(design, new Uint8ClampedArray([...black, ...black, ...white]), 3, 0)
  ).toMatchObject({ changed: 0, shifted: 2 })
  expect(
    pixelDiff(design, new Uint8ClampedArray([...black, ...red, 1, 0, 0, 255]), 3, 2)
  ).toMatchObject({ changed: 1, shifted: 0 })
})
test('B22 · retired badge fades as a new badge appears without editing either screen', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const from = g.createNode('FRAME', page),
    to = g.createNode('FRAME', page)
  const old = g.createNode('FRAME', from.id, { name: 'Trial', opacity: 0.8 })
  g.createNode('TEXT', old.id, { name: 'Badge' })
  const paid = g.createNode('TEXT', to.id, { name: 'Paid' })
  const middle = smartTween(g, page, from, to)!(0.5)
  expect(middle.getChildren(to.id).find((n) => n.name === 'Trial')?.opacity).toBeCloseTo(0.4)
  expect(middle.getNode(paid.id)?.opacity).toBe(0.5)
  expect(g.getChildren(to.id)).toHaveLength(1)
  expect(old.opacity).toBe(0.8)
})

test('B24 · locate a shifted badge separately from a changed warning color', () => {
  const design = new Uint8ClampedArray(80 * 40 * 4),
    shot = design.slice()
  function square(data: Uint8ClampedArray, x: number, y: number, color: number) {
    for (let i = x; i < x + 16; i++)
      for (let j = y; j < y + 16; j++) data.set([color, 20, 0, 255], (j * 80 + i) * 4)
  }
  square(design, 10, 10, 255)
  square(shot, 14, 8, 255)
  square(design, 48, 10, 255)
  square(shot, 48, 10, 60)
  const changes = layerDifferences(design, shot, 80, 15, [
    { name: 'Badge', x: 10, y: 10, width: 16, height: 16 },
    { name: 'Warning', x: 48, y: 10, width: 16, height: 16 }
  ])
  expect(changes.find((c) => c.name === 'Badge')?.offset).toEqual([4, -2])
  expect(changes.find((c) => c.name === 'Warning')?.offset).toBeUndefined()
  expect(changes.find((c) => c.name === 'Warning')?.count).toBe(256)
  expect(
    layerDifferences(design, design, 80, 15, [
      { name: 'Badge', x: 10, y: 10, width: 16, height: 16 }
    ])
  ).toEqual([])
})

test('B30 · a library keeps boolean and number props typed, rejects expressions and unknown variants', () => {
  const spec = {
    version: 1,
    name: 'Counter',
    from: '@company/ui',
    props: {
      disabled: { source: 'Disabled', type: 'boolean' },
      count: { source: 'Items', type: 'number' },
      size: { source: 'Size', type: 'string', options: { Small: 'sm', Large: 'lg' } }
    }
  }
  const values = new Map([
    ['Disabled', 'false'],
    ['Items', '3'],
    ['Size', 'Large']
  ])
  const render = (vue = false) => linkedCode(JSON.stringify(spec), values, vue)
  expect(render()).toContain('disabled={false} count={3} size={"lg"}')
  expect(render(true)).toContain(":disabled='false' :count='3'")
  for (const [key, invalid] of [
    ['Disabled', 'yes'],
    ['Items', '4+5'],
    ['Items', 'Infinity'],
    ['Size', 'Medium']
  ]) {
    const old = values.get(key)!
    values.set(key, invalid)
    expect(render()).toBeUndefined()
    values.set(key, old)
  }
})
test('B31 · a switch changes its knob geometry and color halfway through a variant swap', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const root = g.createNode('FRAME', page)
  const knob = g.createNode('RECTANGLE', root.id, {
    name: 'Knob',
    width: 18,
    x: 2,
    fills: [{ type: 'SOLID', visible: true, opacity: 1, color: { r: 0, g: 0, b: 0, a: 1 } }]
  })
  const previous = sceneFor(g, page)
  g.updateNode(knob.id, {
    x: 24,
    width: 22,
    fills: [{ type: 'SOLID', visible: true, opacity: 1, color: { r: 0, g: 1, b: 0, a: 1 } }]
  })
  const mid = smartTween(g, page, previous.getNode(root.id)!, root, previous)!(0.5).getNode(
    knob.id
  )!
  expect([mid.x, mid.width, mid.fills[0].color.g]).toEqual([13, 20, 0.5])
  expect(previous.getNode(knob.id)?.x).toBe(2)
  expect(knob.x).toBe(24)
})
test('B32 · native handoff preserves layout and literals and omits invisible content', () => {
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, {
    width: 320,
    height: 60,
    cornerRadius: 12
  })
  g.createNode('TEXT', frame.id, { x: 8, y: 10, text: 'Pay "$5" \\(total)\nNow', fontSize: 17 })
  g.createNode('TEXT', frame.id, { visible: false, text: 'hidden note' })
  const swift = nativeCode(g, frame, 'SwiftUI')!,
    android = nativeCode(g, frame, 'Compose')!
  expect(swift).toContain('width: 320, height: 60')
  expect(swift).toContain('offset(x: 8, y: 10)')
  expect(android).toContain('320.dp, 60.dp')
  expect(android).toContain('17.sp')
  expect(android).toContain('\\$5')
  expect(swift + android).not.toContain('hidden note')
})

test('B39 · a resizable price row keeps the margin, gap and flexible description', () => {
  const graph = new SceneGraph()
  const row = graph.createNode('FRAME', graph.getPages()[0].id, {
    width: 320,
    height: 44,
    layoutMode: 'HORIZONTAL',
    itemSpacing: 8,
    paddingLeft: 12,
    paddingRight: 16
  })
  graph.createNode('TEXT', row.id, { text: 'Price', layoutGrow: 1 })
  graph.createNode('TEXT', row.id, { text: '$40' })
  const swift = nativeCode(graph, row, 'SwiftUI')!,
    compose = nativeCode(graph, row, 'Compose')!
  expect(swift).toContain('HStack')
  expect(swift).toContain('spacing: 8')
  expect(swift).toContain('maxWidth: .infinity')
  expect(swift).toContain('leading: 12')
  expect(compose).toContain('Row(')
  expect(compose).toContain('Arrangement.spacedBy(8.dp)')
  expect(compose).toContain('.weight(1f)')
  expect(compose).toContain('end = 16.dp')
  graph.updateNode(row.id, { layoutMode: 'VERTICAL' })
  expect(nativeCode(graph, row, 'Compose')).toContain('Column(')
  expect(nativeCode(graph, row, 'SwiftUI')).toContain('VStack')
})

test('B41 · elevation and shadow softness change continuously without modifying the source', () => {
  const graph = new SceneGraph(),
    page = graph.getPages()[0].id
  const [a, b] = [0, 1].map((i) =>
    graph.createNode('FRAME', page, {
      effects: [
        {
          type: 'DROP_SHADOW',
          visible: true,
          offset: { x: 0, y: i * 10 },
          radius: 4 + i * 8,
          spread: i * 2,
          color: { r: 0, g: 0, b: 0, a: i }
        }
      ]
    })
  )
  const mid = smartTween(graph, page, a, b)!(0.5).getNode(b.id)!
  expect(mid.effects[0]).toMatchObject({
    radius: 8,
    spread: 1,
    offset: { y: 5 },
    color: { a: 0.5 }
  })
  expect(b.effects[0].radius).toBe(12)
})

test('B42 · Flutter checkout uses real widgets, escaped prices and no private draft', () => {
  const g = new SceneGraph(),
    root = g.createNode('FRAME', g.getPages()[0].id, {
      layoutMode: 'VERTICAL',
      itemSpacing: 12,
      paddingLeft: 8
    })
  g.createNode('TEXT', root.id, { text: 'Cost ${total}' })
  g.createNode('TEXT', root.id, { text: 'draft', visible: false })
  g.createNode('RECTANGLE', root.id, { width: 12, height: 12 })
  const code = nativeCode(g, root, 'Flutter')!
  expect(code).toContain('Column(')
  expect(code).toContain('SizedBox(height: 12)')
  expect(code).toContain('Cost \\${total}')
  expect(code).not.toContain('draft')
})

test('B53 · mobile checkout expands to tablet without jumping or modifying the source', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const a = g.createNode('FRAME', page, { width: 320, height: 600 })
  const b = g.createNode('FRAME', page, { width: 800, height: 800 })
  const tween = smartTween(g, page, a, b)
  expect(tween?.(0.5).getNode(b.id)).toMatchObject({ width: 560, height: 700 })
  expect(g.getNode(b.id)?.width).toBe(800)
})

test('B55 · a hidden seat becomes visible on both axes without moving the fixed legend', () => {
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, { width: 200, height: 200 })
  const seat = g.createNode('RECTANGLE', frame.id, { x: 650, y: 260, width: 50, height: 40 })
  const legend = g.createNode('TEXT', frame.id, { prototypeFixed: true, x: 10, y: 10 })
  for (const axis of ['x', 'y'] as const)
    scrollScene(g, frame, scrollDistance(g, frame, seat, axis), 0, axis)
  expect(seat.x + seat.width).toBe(200)
  expect(seat.y + seat.height).toBe(200)
  expect(legend).toMatchObject({ x: 10, y: 10 })
})

test('B59 · a pinned Figma instruction retains its offset and category on import', () => {
  const g = new SceneGraph()
  const card = g.createNode('FRAME', g.getPages()[0].id)
  Object.assign(card.source.fig.rawNodeFields, {
    annotations: [
      {
        label: 'Tap',
        offset: { x: 12, y: 26 },
        categoryId: { sessionID: 9, localID: 4 },
        properties: [{ type: 'WIDTH' }]
      }
    ]
  })
  expect(notes(card).get('fig:0')).toEqual({
    text: 'Tap',
    category: 'fig:9:4',
    offset: { x: 12, y: 26 },
    pins: ['geometry/width']
  })
})

test('B63 · product tags wrap and keep separate line spacing on Flutter', () => {
  const g = new SceneGraph()
  const tags = g.createNode('FRAME', g.getPages()[0].id, {
    layoutMode: 'HORIZONTAL',
    layoutWrap: 'WRAP',
    itemSpacing: 8,
    counterAxisSpacing: 12
  })
  for (const text of ['Hot', 'New', 'Popular']) g.createNode('TEXT', tags.id, { text })
  const code = nativeCode(g, tags, 'Flutter')
  expect(code).toContain('Wrap(spacing: 8, runSpacing: 12')
  expect(code).not.toContain('Positioned')
})

test('B65–70 · report exact button color change and ignore a matching neighbour', () => {
  const design = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 255])
  const shot = new Uint8ClampedArray([0, 255, 0, 255, 0, 0, 0, 255])
  const regions = ['Pay', 'Back'].map((name, x) => ({ name, x, y: 0, width: 1, height: 1 }))
  expect(layerDifferences(design, shot, 2, 0, regions)).toMatchObject([
    { name: 'Pay', sample: '#ff0000ff → #00ff00ff', count: 1 }
  ])
})

test('B56 · changing a nested card shortcut does not change a sibling instance', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const component = g.createNode('COMPONENT', page)
  g.createNode('RECTANGLE', component.id, { prototypeClick: 'back' })
  const outer = g.createNode('INSTANCE', page)
  const children = ['Billing', 'Shipping'].map((name) => {
    const card = g.createNode('INSTANCE', outer.id, { name, componentId: component.id })
    return g.createNode('RECTANGLE', card.id)
  })
  g.updateNode(children[0].id, { prototypeClick: 'payment' })
  expect(
    children.map((n) => rulesFor(g, n).find((r) => r.trigger === 'ON_CLICK')?.actions[0].target)
  ).toEqual(['payment', 'back'])
})

test('B76 · replacing the help overlay leaves checkout and original undo data alone', () => {
  const g = new SceneGraph()
  const source = g.createNode('FRAME', g.getPages()[0].id, {
    prototypeClick: 'checkout',
    prototypeRules: [
      { trigger: 'ON_HOVER', actions: [{ kind: 'OVERLAY', target: 'help', duration: 250 }] }
    ]
  })
  const rules = retargetRules(source, 'help', 'support')
  expect(rules?.[0].actions[0]).toMatchObject({ kind: 'OVERLAY', target: 'support', duration: 250 })
  expect(source.prototypeClick).toBe('checkout')
  expect(source.prototypeRules[0].actions[0].target).toBe('help')
})
