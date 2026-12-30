import { test, expect } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { notes } from '@/app/editor/handoff/annotations'
import { linkedCode } from '@/app/editor/handoff/mapping'
import { nativeCode } from '@/app/editor/handoff/native'
import { pixelDiff, layerDifferences, compareRegions } from '@/app/editor/handoff/pixels'
import {
  rulesFor,
  scrollDistance,
  scrollScene,
  smartTween,
  sceneFor
} from '@/app/editor/handoff/playback'
import { retargetRules } from '@/app/editor/handoff/prototype'

test('reviewer distinguishes truncated differences from regions that were never checked', () => {
  const original = new Uint8ClampedArray(400 * 400 * 4)
  const actual = original.slice()
  actual[0] = 255
  const layers = Array.from({ length: 78 }, (_, i) => ({
    name: String(i),
    x: 0,
    y: 0,
    width: 400,
    height: 400
  }))
  const result = compareRegions(original, actual, 400, 0, layers)
  expect(result.total).toBe(75)
  expect(result.items.length).toBe(12)
  expect(result.skipped).toBe(3)
})
test('a moving knob still takes the short rotation path when a label appears', () => {
  const g = new SceneGraph()
  const frames = [0, 1].map((i) => {
    const frame = g.createNode('FRAME', g.getPages()[0].id)
    g.createNode('RECTANGLE', frame.id, { name: 'knob', x: 100 * i, rotation: i ? 10 : 350 })
    return frame
  })
  g.createNode('TEXT', frames[1].id, { name: 'new' })
  const middle = expectDefined(smartTween(g, g.getPages()[0].id, frames[0], frames[1]))(0.5)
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
  const middle = expectDefined(smartTween(g, page, from, to))(0.5)
  expect(middle.getChildren(to.id).find((n) => n.name === 'Trial')?.opacity).toBeCloseTo(0.4)
  expect(middle.getNode(paid.id)?.opacity).toBe(0.5)
  expect(g.getChildren(to.id)).toHaveLength(1)
  expect(old.opacity).toBe(0.8)
})

test('a designer distinguishes exact matches, 8px shifts and an out-of-range badge without false precision', () => {
  const width = 80
  function badge(dx: number, dy: number) {
    const frame = new Uint8ClampedArray(width * width * 4)
    for (let y = 30; y < 50; y++)
      for (let x = 30; x < 50; x++) frame.set([x, y, 75, 255], 4 * ((y + dy) * width + x + dx))
    return frame
  }
  for (const [dx, dy] of [
    [0, 0],
    [8, -8],
    [-8, 0],
    [0, 9],
    [-9, 8]
  ]) {
    const result = compareRegions(badge(0, 0), badge(dx, dy), width, 0, [
      { name: 'Badge', x: 30, y: 30, width: 20, height: 20 }
    ])
    if (!dx && !dy) expect(result.total).toBe(0)
    else if (Math.max(Math.abs(dx), Math.abs(dy)) === 9) {
      expect(result.items[0].outOfRange).toBe(true)
      expect(result.items[0].offset).toBeUndefined()
    } else expect(result.items[0].offset).toEqual([dx, dy])
  }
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
    const old = expectDefined(values.get(key))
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
  const mid = expectDefined(
    expectDefined(smartTween(g, page, expectDefined(previous.getNode(root.id)), root, previous))(
      0.5
    ).getNode(knob.id)
  )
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
  const swift = expectDefined(nativeCode(g, frame, 'SwiftUI')),
    android = expectDefined(nativeCode(g, frame, 'Compose'))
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
  const swift = expectDefined(nativeCode(graph, row, 'SwiftUI')),
    compose = expectDefined(nativeCode(graph, row, 'Compose'))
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
  const mid = expectDefined(expectDefined(smartTween(graph, page, a, b))(0.5).getNode(b.id))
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
  g.createNode('TEXT', root.id, { text: `Cost \${total}` })
  g.createNode('TEXT', root.id, { text: 'draft', visible: false })
  g.createNode('RECTANGLE', root.id, { width: 12, height: 12 })
  const code = expectDefined(nativeCode(g, root, 'Flutter'))
  expect(code).toContain('Column(')
  expect(code).toContain('SizedBox(height: 12)')
  const priceVariable = '$'
  expect(code).toContain('Cost \\' + priceVariable + '{total}')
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
  card.source = { ...card.source, fig: { ...card.source.fig, rawNodeFields: {} } }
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

test('rerouting the timed checkout keeps a click on the same original receipt', () => {
  const g = new SceneGraph()
  const source = g.createNode('FRAME', g.getPages()[0].id, {
    prototypeRules: [
      { trigger: 'ON_CLICK', actions: [{ kind: 'NAVIGATE', target: 'receipt' }] },
      { trigger: 'AFTER_TIMEOUT', delay: 800, actions: [{ kind: 'NAVIGATE', target: 'receipt' }] }
    ]
  })
  const rules = retargetRules(source, 'receipt', 'help', 1)
  expect(rules?.map((r) => r.actions[0].target)).toEqual(['receipt', 'help'])
  expect(rules?.[1].delay).toBe(800)
  expect(source.prototypeRules[1].actions[0].target).toBe('receipt')
})

test('reviewers can distinguish a semi-transparent edge from a changed brand colour at each breakpoint', () => {
  for (const width of [320, 768, 1440]) {
    const design = new Uint8ClampedArray(width * 4).fill(255)
    const capture = design.slice()
    capture[3] = 190
    capture[4] = 0
    expect(pixelDiff(design, capture, width, 0)).toMatchObject({
      uncertain: 1,
      changed: 1,
      shifted: 0
    })
  }
})

test('checkout animation respects the matching budget and never mutates the destination', () => {
  for (const count of [399, 400, 401]) {
    const g = new SceneGraph(),
      page = g.getPages()[0].id
    const start = g.createNode('FRAME', page),
      end = g.createNode('FRAME', page)
    for (let i = 0; i < count; i++) {
      g.createNode('RECTANGLE', start.id, { name: String(i), x: 0 })
      g.createNode('RECTANGLE', end.id, { name: String(i), x: 100 })
    }
    const tween = smartTween(g, page, start, end)
    expect(!!tween).toBe(count <= 400)
    expect(g.getChildren(end.id).every((n) => n.x === 100)).toBe(true)
  }
})

test('A cashier scrolls products vertically without sliding sideways or moving the checkout bar', () => {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    width: 100,
    height: 100,
    clipsContent: true,
    prototypeScroll: 'VERTICAL'
  })
  const content = graph.createNode('RECTANGLE', frame.id, { width: 400, height: 800 })
  const checkout = graph.createNode('FRAME', frame.id, { y: 80, prototypeFixed: true })
  expect(scrollScene(graph, frame, 60, 0, 'x')).toBe(0)
  expect(content.x).toBe(0)
  expect(scrollScene(graph, frame, 60, 0, 'y')).toBe(60)
  expect(content.y).toBe(-60)
  expect(checkout.y).toBe(80)
  graph.updateNode(frame.id, { prototypeScroll: 'NONE' })
  expect(scrollScene(graph, frame, 10, 60, 'y')).toBe(60)
})
test('A masked portrait uses the complete rendered frames instead of exposing layers in between', () => {
  const g = new SceneGraph()
  const page = g.getPages()[0].id
  const a = g.createNode('FRAME', page, { width: 120, height: 120 })
  const b = g.createNode('FRAME', page, { width: 120, height: 120 })
  g.createNode('ELLIPSE', a.id, { isMask: true, name: 'Crop' })
  g.createNode('RECTANGLE', a.id, { name: 'Photo' })
  g.createNode('RECTANGLE', b.id, { name: 'Photo' })
  expect(smartTween(g, page, a, b)).toBeUndefined()
})

test('changing a nested crop between screens never reveals hidden content in an interpolated layer', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const source = g.createNode('FRAME', page, { width: 200, height: 200 })
  const target = g.createNode('FRAME', page, { width: 200, height: 200 })
  for (const root of [source, target]) {
    const window = g.createNode('FRAME', root.id, {
      name: 'Window',
      width: 40,
      height: 40,
      clipsContent: root === source
    })
    g.createNode('RECTANGLE', window.id, { name: 'Card', width: 120, height: 120 })
  }
  expect(smartTween(g, page, source, target)).toBeUndefined()
})

test('a matching mask and its photo move together at the midpoint without changing either screen', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const screens = [10, 70].map((x) => {
    const frame = g.createNode('FRAME', page, { width: 150, height: 150 })
    const mask = g.createNode('ELLIPSE', frame.id, {
      isMask: true,
      name: 'Crop',
      x,
      width: 40,
      height: 40
    })
    const content = g.createNode('RECTANGLE', frame.id, {
      name: 'Artwork',
      fills: [
        {
          type: 'IMAGE',
          imageHash: 'portrait',
          visible: true,
          opacity: 1,
          color: { r: 1, g: 1, b: 1, a: 1 }
        }
      ],
      x,
      width: 40,
      height: 40
    })
    return { frame, mask, content }
  })
  const mid = smartTween(g, page, screens[0].frame, screens[1].frame)?.(0.5)
  expect(mid?.getNode(screens[1].mask.id)).toMatchObject({ isMask: true, x: 40 })
  expect(mid?.getNode(screens[1].content.id)?.x).toBe(40)
  expect(mid?.getNode(screens[1].content.id)?.fills[0].imageHash).toBe('portrait')
  expect(screens.map((s) => s.mask.x)).toEqual([10, 70])
  const photo = screens[1].content
  g.updateNode(photo.id, { fills: [{ ...photo.fills[0], imageHash: 'other' }] })
  expect(smartTween(g, page, screens[0].frame, screens[1].frame)).toBeUndefined()
})

test('a checkout total moves continuously while the portrait switches from a circular mask to a cropped rectangle', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const screens = [false, true].map((cropped) => {
    const frame = g.createNode('FRAME', page, { width: 300, height: 300 })
    const avatar = g.createNode('FRAME', frame.id, {
      name: 'Portrait',
      width: 64,
      height: 64,
      clipsContent: cropped
    })
    if (!cropped)
      g.createNode('ELLIPSE', avatar.id, { isMask: true, width: 54, height: 54, name: 'Mask' })
    g.createNode('RECTANGLE', avatar.id, { name: 'Photo', width: 96, height: 96 })
    const total = g.createNode('TEXT', frame.id, {
      name: 'Pay',
      text: 'Pay',
      x: cropped ? 200 : 40
    })
    return { frame, avatar, total }
  })
  const [a, b] = screens
  const animate = smartTween(g, page, a.frame, b.frame)
  for (const t of [0.25, 0.5, 0.75]) {
    const view = animate?.(t)
    expect(view?.getNode(b.total.id)?.x).toBe(40 + 160 * t)
    expect(view?.getNode(a.avatar.id)?.opacity).toBe(1 - t)
    expect(view?.getNode(b.avatar.id)?.opacity).toBe(t)
    expect(view?.getNode(b.avatar.id)?.clipsContent).toBe(true)
    expect(view?.getChildren(a.avatar.id)[0].isMask).toBe(true)
    expect(view?.getChildren(a.avatar.id)[1].parentId).toBe(a.avatar.id)
  }
  expect(g.getNode(a.avatar.id)?.parentId).toBe(a.frame.id)
  expect(b.total.x).toBe(200)
})

test('a purchase stays in motion as the top-level portrait mask changes shape, with neither portrait escaping its own mask', () => {
  const g = new SceneGraph()
  const page = g.getPages()[0].id
  const [before, after] = [false, true].map((second) => {
    const screen = g.createNode('FRAME', page, { width: 360, height: 200 })
    const button = g.createNode('RECTANGLE', screen.id, {
      name: 'Pay',
      x: second ? 200 : 40,
      y: 120,
      width: 80,
      height: 40
    })
    const mask = g.createNode(second ? 'ELLIPSE' : 'RECTANGLE', screen.id, {
      isMask: true,
      name: 'Avatar',
      x: second ? 100 : 20,
      y: 12,
      width: 64,
      height: 64
    })
    const photo = g.createNode('RECTANGLE', screen.id, {
      name: 'Photo',
      x: second ? 92 : 12,
      y: 4,
      width: 80,
      height: 80
    })
    return { screen, button, mask, photo }
  })
  const viewAt = expectDefined(smartTween(g, page, before.screen, after.screen))
  for (const [t, expectedX] of [
    [0, 40],
    [0.25, 80],
    [0.5, 120],
    [0.75, 160],
    [1, 200]
  ]) {
    const view = viewAt(t)
    expect(view.getNode(after.button.id)?.x).toBe(expectedX)
    for (const shot of [before, after]) {
      const photo = expectDefined(view.getNode(shot.photo.id))
      const container = expectDefined(view.getNode(expectDefined(photo.parentId)))
      expect(container.parentId).toBe(after.screen.id)
      expect(container.childIds).toEqual([shot.mask.id, shot.photo.id])
      expect(view.getNode(shot.mask.id)?.isMask).toBe(true)
      expect(container.opacity).toBe(shot === before ? 1 - t : t)
      expect(container.x + photo.x).toBe(12 + 80 * t)
      expect(shot.photo.parentId).toBe(shot.screen.id)
    }
  }
})
