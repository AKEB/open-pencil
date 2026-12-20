import { expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { devices, saveDevice } from '@/app/editor/handoff/device-preview'
import { previewLayout, previewTarget } from '@/app/editor/handoff/sandbox'

test('a developer previews other button sizes without mutating either variant or an unrelated layer', () => {
  const g = new SceneGraph(),
    page = g.getPages()[0].id
  const set = g.createNode('COMPONENT_SET', page)
  const first = g.createNode('COMPONENT', set.id, { name: 'Buy', width: 120 })
  const next = g.createNode('COMPONENT', set.id, {
    name: 'Buy now',
    width: 150,
    layoutMode: 'HORIZONTAL'
  })
  const other = g.createNode('FRAME', page)
  for (const width of [320, 768, 1440]) {
    const { scene } = previewLayout(g, first.id, next.id, width)
    expect(scene.getNode(next.id)?.width).toBe(width)
    expect(g.getNode(next.id)?.width).toBe(150)
    expect(first.width).toBe(120)
  }
  expect(() => previewLayout(g, first.id, other.id, 320)).toThrow()
})

test('a reviewer rotates a phone and enlarges Russian copy without changing the shared design', () => {
  const g = new SceneGraph()
  const page = g.getPages()[0].id
  const card = g.createNode('FRAME', page, { width: 300, height: 640 })
  const nested = g.createNode('FRAME', card.id)
  const label = g.createNode('TEXT', nested.id, {
    text: 'Подтвердить заказ и оплатить доставку',
    fontSize: 16,
    styleRuns: [{ start: 0, length: 11, style: { fontSize: 20 } }]
  })
  const other = g.createNode('TEXT', page, { fontSize: 14 })
  const { scene } = previewLayout(g, card.id, card.id, 320, {
    height: 640,
    rotate: true,
    textScale: 1.5
  })
  expect(scene.getNode(card.id)).toMatchObject({ width: 640, height: 320 })
  expect(scene.getNode(label.id)?.fontSize).toBe(24)
  expect(scene.getNode(label.id)?.styleRuns[0].style.fontSize).toBe(30)
  expect(scene.getNode(other.id)?.fontSize).toBe(14)
  expect(label.styleRuns[0].style.fontSize).toBe(20)
  expect(label.fontSize).toBe(16)
  expect(card.width).toBe(300)
  expect(() => previewLayout(g, card.id, card.id, 320, { textScale: Infinity })).toThrow()
})

test('the reviewer can bind each viewport to its own design, and missing variants never silently fall back', () => {
  const graph = new SceneGraph()
  const set = graph.createNode('COMPONENT_SET', graph.getPages()[0].id)
  const desktop = graph.createNode('COMPONENT', set.id, { name: 'Desktop', width: 1440 })
  const mobile = graph.createNode('COMPONENT', set.id, { name: 'Phone', width: 320 })
  const bindings = { 320: mobile.id, 1440: desktop.id }
  expect(previewTarget(graph, desktop.id, 320, bindings)).toBe(mobile.id)
  expect(previewTarget(graph, desktop.id, 768, bindings)).toBe(desktop.id)
  expect(previewTarget(graph, desktop.id, 1440, bindings)).toBe(desktop.id)
  graph.updateNode(mobile.id, { visible: false })
  expect(previewTarget(graph, desktop.id, 320, bindings)).toBeNull()
  expect(desktop.width).toBe(1440)
})

test('a designer sends a nested checkout with separate device dimensions to a reviewer and the desktop layout stays unchanged', async () => {
  await initCodec()
  const g = new SceneGraph()
  const n = g.createNode('FRAME', g.getPages()[0].id, {
    width: 500,
    height: 500,
    layoutMode: 'VERTICAL'
  })
  const panel = g.createNode('FRAME', n.id, {
    layoutMode: 'HORIZONTAL',
    layoutAlignSelf: 'STRETCH',
    minWidth: 280,
    maxWidth: 900
  })
  const label = g.createNode('TEXT', panel.id, { fontSize: 14, text: 'Pay' })
  const sizes = [
    [320, 390, 844],
    [768, 820, 1180],
    [1440, 1512, 982]
  ]
  for (const [slot, width, height] of sizes)
    g.updateNode(n.id, {
      pluginData: saveDevice(n, {
        slot,
        width,
        height,
        target: n.id,
        textScale: 1.5,
        viewport: 'device'
      })
    })
  const copy = await parseFigFile((await exportFigFile(g)).slice().buffer)
  const all = devices(expectDefined(copy.getNode(n.id)))
  expect(all.map((s) => [s.slot, s.width, s.height])).toEqual(sizes)
  for (const d of all) {
    const { scene } = previewLayout(copy, n.id, d.target, d.width, d)
    expect(scene.getNode(n.id)).toMatchObject({ width: d.width, height: d.height })
    expect(scene.getNode(label.id)?.fontSize).toBe(21)
    expect(scene.getNode(panel.id)?.width).toBeLessThanOrEqual(900)
  }
  expect(copy.getNode(n.id)?.width).toBe(500)
  expect(() => saveDevice(n, { ...all[0], height: 0 })).toThrow()
})
