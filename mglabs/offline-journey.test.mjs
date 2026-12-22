import { afterEach, expect, test } from 'bun:test'

import { Window } from 'happy-dom'
import { toUint8Array } from 'js-base64'

import { imageDataURL } from '@open-pencil/scene-graph/images'

import { offlineHTML } from '../src/app/editor/handoff/offline.ts'

let win
afterEach(() => win?.close())
const link = (to, opts = {}) => ({ x: 10, y: 10, w: 40, h: 40, to, ...opts })
function open(screens, media, position, fields) {
  const html = offlineHTML(
    screens.map((links, i) => ({
      image: 'data:image/png;base64,YQ==',
      links,
      fields: i === 0 ? fields : undefined,
      anchor: 'BOTTOM_RIGHT',
      designWidth: 400,
      position: i === 1 ? position : undefined,
      dim: 0.65,
      outside: true,
      media: i === 0 ? media : undefined
    }))
  )
  return runPage(html)
}
function runPage(html) {
  const [body, script] = html.split('<script>')
  const w = (win = new Window({
    settings: {
      enableJavaScriptEvaluation: true,
      disableCSSFileLoading: true,
      disableJavaScriptFileLoading: true,
      disableIframePageLoading: true
    }
  }))
  const d = w.document
  d.write(body)
  const animations = []
  w.HTMLElement.prototype.getBoundingClientRect = () => ({
    left: 100,
    top: 50,
    width: 200,
    height: 100
  })
  w.HTMLElement.prototype.animate = (frames, timing) => {
    const a = { frames, timing }
    animations.push(a)
    return a
  }
  w.HTMLElement.prototype.getAnimations = () => []
  w.HTMLElement.prototype.setPointerCapture = () => undefined
  // Happy DOM lacks the shorthand option constructor in some versions.
  w.Option ??= function Option(label, value) {
    const el = d.createElement('option')
    el.textContent = label
    el.value = value
    return el
  }
  w.eval(script.split('</script>')[0])
  const pages = [...d.querySelectorAll('main')]
  const visible = () => pages.flatMap((p, i) => (p.hidden ? [] : [i]))
  const button = (i) => pages[i].querySelector('button')
  function pointer(type, x = 130, target = pages[0]) {
    target.dispatchEvent(
      new w.PointerEvent('pointer' + type, {
        clientX: x,
        clientY: 70,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
        isPrimary: true
      })
    )
  }
  return { w, d, visible, button, pages, animations, pointer, html }
}
test('F007 F012 T103 T118 T119 T127 T129 | open the responsive file, pay in one click and go back without editor or animation', () => {
  const { html, button, visible, animations } = open([[link(1)], [link(-1)]])
  expect(html).toContain('max-width:100vw;max-height:100vh')
  expect(visible()).toEqual([0])
  button(0).click()
  expect(visible()).toEqual([1])
  button(1).click()
  expect(visible()).toEqual([0])
  expect(animations).toHaveLength(0)
})
test('F010 T122 T123 T124 T126 | open a dimmed address sheet, swap it for confirmation, dismiss to original cart', () => {
  const { pages, button, visible, d, w } = open([
    [link(1, { overlay: true })],
    [link(2, { overlay: true, swap: true })],
    []
  ])
  button(0).click()
  expect(visible()).toEqual([0, 1])
  expect(pages[0].inert).toBe(true)
  expect(pages[1].style.getPropertyValue('--dim')).toBe('0.65')
  button(1).click()
  expect(visible()).toEqual([0, 2])
  button(0).click()
  expect(visible()).toEqual([0, 2])
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }))
  expect(visible()).toEqual([0])
})
for (const [trigger, title] of [
  ['enter', 'T105 T107 | hovering enters product details'],
  ['leave', 'T108 | details disappear only after leaving'],
  ['press', 'mouse press works before release']
]) {
  test(title + ' on an offset, scaled screen', () => {
    const { pointer, visible } = open([[link(1, { pointer: trigger })], []])
    pointer('move', 105)
    expect(visible()).toEqual([0])
    pointer('move')
    if (trigger !== 'enter') {
      expect(visible()).toEqual([0])
      if (trigger === 'leave') pointer('move', 205)
      else pointer('down')
    }
    expect(visible()).toEqual([1])
  })
}
for (const [kind, title] of [
  ['drag', 'T104 | cross the drag threshold'],
  ['release', 'T109 | release inside the same area']
]) {
  test(title + ' after a cancelled purchase', () => {
    const { pointer, button, visible } = open([[link(1, { [kind]: true })], []])
    const fire = (event, x) => pointer(event, x, button(0))
    fire('down')
    fire('cancel')
    fire('up', kind === 'drag' ? 180 : 130)
    expect(visible()).toEqual([0])
    fire('down')
    fire('move', kind === 'drag' ? 180 : 130)
    expect(visible()).toEqual([0])
    fire('up', kind === 'drag' ? 180 : 130)
    expect(visible()).toEqual([1])
  })
}
test('T110 T112 T130 T132 T133 | keyboard opens with a fade, then timer moves receipt in from left', async () => {
  const { w, d, visible, animations } = open([
    [link(1, { key: 65, motion: 240 })],
    [link(2, { timer: 24, from: 'LEFT', motion: 350 })],
    []
  ])
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'a', keyCode: 65 }))
  expect(visible()).toEqual([1])
  expect(animations[0].frames[0].opacity).toBe(0)
  await Bun.sleep(65)
  expect(visible()).toEqual([2])
  expect(animations[1].frames[0].transform).toBe('translate(-100%,0%)')
  expect(animations[1].timing.duration).toBe(350)
})
for (const cue of [0, 2]) {
  test(
    cue
      ? 'T113 | training at the 2 second mark reveals payment'
      : 'T114 | continue only after training finishes',
    () => {
      const { d, w, visible } = open([[], []], { data: 'data:video/mp4;base64,YQ==', cue, to: 1 })
      const v = d.querySelector('video')
      Object.defineProperty(v, 'currentTime', { value: 1, configurable: true })
      v.dispatchEvent(new w.Event('timeupdate'))
      expect(visible()).toEqual([0])
      Object.defineProperty(v, cue ? 'currentTime' : 'ended', {
        value: cue || true,
        configurable: true
      })
      v.dispatchEvent(new w.Event(cue ? 'timeupdate' : 'ended'))
      expect(visible()).toEqual([1])
    }
  )
}

test('T125 T128 | show targets on request and pin the offer to lower right', () => {
  const { pages, w, d, button } = open([[link(1, { overlay: true })], []])
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'h' }))
  expect(d.body.classList.contains('hints')).toBe(true)
  button(0).click()
  expect(pages[1].style.placeSelf).toBe('end end')
})
test('T131 | next page pushes the original out, an early return removes its copy', () => {
  const { button, animations, d } = open([
    [link(1, { from: 'RIGHT', motion: 300, push: true })],
    [link(-1)]
  ])
  button(0).click()
  expect(animations[0].frames[1].transform).toBe('translate(-100%,0%)')
  expect(animations[1].frames[0].transform).toBe('translate(100%,0%)')
  button(1).click()
  expect(d.querySelectorAll('main').length).toBe(2)
})

test('T125 | manual coordinates follow the scaled checkout, closing restores the basket', () => {
  const { pages, button, visible } = open([[link(1, { overlay: true })], [link(-1)]], undefined, {
    x: 20,
    y: 36
  })
  button(0).click()
  expect(pages[1].style.left).toBe('110px')
  expect(pages[1].style.top).toBe('68px')
  button(1).click()
  expect(visible()).toEqual([0])
})

test('T149 T150 T151 | type a name, filter a two-row tariff and restart without leaving customer data', () => {
  const box = { x: 0, y: 0, w: 100, h: 45 }
  const { d, w } = open([[]], undefined, undefined, [
    box,
    {
      ...box,
      y: 50,
      rows: [
        ['Offer', 'Price'],
        ['Standard', '19'],
        ['Plus', '39']
      ]
    }
  ])
  const name = d.querySelector('input[aria-label="Demo 1"]')
  name.value = 'Алёна'
  name.dispatchEvent(new w.Event('input', { bubbles: true }))
  const search = d.querySelector('input[type=search]')
  const rows = [...d.querySelectorAll('tbody tr')]
  expect(rows.length).toBe(2)
  search.value = 'plus'
  search.dispatchEvent(new w.Event('input', { bubbles: true }))
  expect(rows.filter((r) => !r.hidden).map((r) => r.cells[1].textContent)).toEqual(['39'])
  expect(name.value).toBe('Алёна')
  d.getElementById('restart').click()
  expect(name.value).toBe('')
  expect(rows.every((r) => !r.hidden)).toBe(true)
})

test('T153 F025 T145 | deliver both paths of a booking as one offline file, restart, never publish variables', async () => {
  const { SceneGraph } = await import('@open-pencil/scene-graph')
  const { parsePrototypeExpression } = await import('@open-pencil/scene-graph/variables')
  const { presentation } = await import('../src/app/editor/handoff/presentation.ts')
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  graph.addCollection({
    id: 'rooms',
    name: 'Rooms',
    defaultModeId: 'normal',
    modes: [{ modeId: 'normal', name: 'Normal' }],
    variableIds: []
  })
  graph.addVariable({
    id: 'n',
    collectionId: 'rooms',
    type: 'FLOAT',
    name: 'Guests',
    valuesByMode: { normal: 2 },
    description: '',
    hiddenFromPublishing: false,
    codeSyntax: {}
  })
  const screen = (name, x) => graph.createNode('FRAME', page, { x, name, width: 320, height: 200 })
  const start = screen('Check', 0),
    family = screen('Family', 420),
    pair = screen('Double', 840)
  const choose = {
    kind: 'CONDITIONAL',
    branches: [
      {
        condition: parsePrototypeExpression(graph, '{Guests} > 2', 'BOOLEAN'),
        actions: [{ kind: 'NAVIGATE', target: family.id }]
      },
      { actions: [{ kind: 'NAVIGATE', target: pair.id }] }
    ]
  }
  const add = {
    kind: 'SET_VARIABLE',
    variableId: 'n',
    value: parsePrototypeExpression(graph, '{Guests} + 1', 'FLOAT')
  }
  graph.createNode('RECTANGLE', start.id, {
    x: 0,
    y: 0,
    width: 120,
    height: 80,
    prototypeRules: [{ trigger: 'ON_CLICK', actions: [choose] }]
  })
  graph.createNode('RECTANGLE', start.id, {
    x: 180,
    y: 0,
    width: 120,
    height: 80,
    prototypeRules: [{ trigger: 'MOUSE_ENTER', actions: [add, choose] }]
  })
  const store = {
    graph,
    state: { currentPageId: page, sceneVersion: 1 },
    renderExportImage: async () =>
      toUint8Array(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII='
      )
  }
  const reader = globalThis.FileReader
  try {
    globalThis.FileReader = class {
      async readAsDataURL(blob) {
        this.result = imageDataURL(new Uint8Array(await blob.arrayBuffer()))
        this.onload()
      }
    }
    const delivery = await presentation(store, start.id, true)
    expect(delivery.omissions).toEqual([])
    const html = offlineHTML(delivery.slides)
    expect(html).not.toContain('Guests')
    const { d, visible, pointer, pages } = runPage(html)
    pages[0].querySelector('button:not([hidden])').click()
    expect(delivery.names[visible()[0]]).toBe('Double')
    d.getElementById('restart').click()
    pointer('move', 245)
    expect(delivery.names[visible()[0]]).toBe('Family')
    expect(graph.resolveVariableForNode(start.id, 'n')).toBe(2)
  } finally {
    if (reader) globalThis.FileReader = reader
    else delete globalThis.FileReader
  }
})
