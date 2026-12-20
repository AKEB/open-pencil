import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { expectDefined } from '@open-pencil/test-support/assert'

import { timeline, saveTimeline, motionSVG, seek } from '@/app/editor/handoff/timeline'
test('motion survives transfer to a developer, with a stable reduced motion frame', async () => {
  await initCodec()
  const { graph } = createEditor()
  const n = graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Pay' })
  const keys = [
    { ms: 0, x: -50, y: 0, opacity: 0 },
    { ms: 500, x: 0, y: 0, opacity: 1 }
  ]
  graph.updateNode(n.id, { pluginData: saveTimeline(n, keys) })
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const restored = expectDefined(timeline(copy.getChildren(copy.getPages()[0].id)[0]))
  expect(restored).toEqual(keys)
  expect(seek(restored, 250)).toEqual({ ms: 250, x: -25, y: 0, opacity: 0.5 })
  expect(seek(restored, 0, true)).toEqual(keys[1])
  expect(() => saveTimeline(n, [keys[0], keys[0]])).toThrow()
  expect(() => motionSVG('https://outside', 24, 24, keys)).toThrow()
  expect(motionSVG('data:image/png;base64,AAAA', 24, 24, keys)).toContain('500ms')
})
test('an untrusted model cannot add executable instructions or expand inspector permissions', async () => {
  const { parseTrack } = await import('@/app/editor/handoff/timeline')
  const { parseWidget, dimensions } = await import('@/app/editor/handoff/inspector-widget')
  expect(() =>
    parseTrack(
      '[{"ms":0,"x":0,"y":0,"opacity":1,"action":"send"},{"ms":1,"x":0,"y":0,"opacity":1}]'
    )
  ).toThrow()
  expect(() => parseWidget(dimensions.replace('inspect.selection', 'write.document'))).toThrow()
  expect(JSON.parse(parseWidget(dimensions)).permission).toBe('inspect.selection')
})

test('a designer chooses a gentle start and the developer gets the same curve in CSS and SVG', async () => {
  const { motionDetails } = await import('@/app/editor/handoff/motion-inspect')
  const { graph } = createEditor()
  const n = graph.createNode('FRAME', graph.getPages()[0].id)
  const keys = [
    { ms: 0, x: 0, y: 0, opacity: 0, easing: 'smooth' as const },
    { ms: 400, x: 80, y: 0, opacity: 1 },
    { ms: 800, x: 100, y: 0, opacity: 1 }
  ]
  graph.updateNode(n.id, { pluginData: saveTimeline(n, keys) })
  expect(seek(keys, 100).x).toBe(12.5)
  expect(seek(keys, 600).x).toBe(90)
  expect(seek(keys, 100, true).x).toBe(100)
  expect(motionDetails(n)?.CSS).toContain('cubic-bezier(0.333333,0,0.666667,1)')
  const svg = motionSVG('data:image/png;base64,AAAA', 200, 100, keys)
  expect(svg).toContain('calcMode="spline"')
  expect(svg).toContain('keySplines="0.333333 0 0.666667 1;0 0 1 1"')
})

test('the custom price reveal reaches the same midpoint in the saved file, player and handoff', async () => {
  await initCodec()
  const { motionDetails } = await import('@/app/editor/handoff/motion-inspect')
  const { graph } = createEditor()
  const node = graph.createNode('FRAME', graph.getPages()[0].id)
  const keys = [
    {
      ms: 0,
      x: 0,
      y: 0,
      opacity: 0,
      easing: [0.25, 0, 0.75, 0] as [number, number, number, number]
    },
    { ms: 800, x: 80, y: 0, opacity: 1 }
  ]
  graph.updateNode(node.id, { pluginData: saveTimeline(node, keys) })
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const layer = expectDefined(copy.getNode(node.id))
  const restored = expectDefined(timeline(layer))
  expect(seek(restored, 400).x).toBeCloseTo(10, 4)
  expect(seek(restored, 400).opacity).toBeCloseTo(0.125, 4)
  expect(seek(restored, 400, true).x).toBe(80)
  expect(motionDetails(layer)?.CSS).toContain('cubic-bezier(0.25,0,0.75,0)')
  expect(motionSVG('data:image/png;base64,AAAA', 200, 100, restored)).toContain(
    'keySplines="0.25 0 0.75 0"'
  )
  keys[0].easing = [-1, 0, 0.1, 0]
  expect(() => saveTimeline(node, keys)).toThrow()
})

test('two projects adopt the same timing, a local override survives the next release and one undo restores only the first project', async () => {
  const { applyTiming, timingPayload, readTiming, linkedTiming } =
    await import('@/app/editor/handoff/timing')
  const keys = [
    { ms: 0, x: -5, y: 0, opacity: 0 },
    { ms: 300, x: 0, y: 0, opacity: 1 }
  ]
  const release = timingPayload('Entry', keys)
  const changed = readTiming(
    timingPayload('Entry', [
      { ...keys[0], easing: [0.1, 0, 0.2, 1] },
      { ...keys[1], ms: 700 }
    ])
  )
  const projects = [createEditor(), createEditor()].map((editor) => {
    const { graph } = editor
    const nodes = [-5, -30, -40].map((x) => {
      const n = graph.createNode('FRAME', editor.state.currentPageId, { name: 'Item ' + x })
      applyTiming(editor, n.id, [{ ...keys[0], x }, keys[1]], readTiming(release), false)
      return n.id
    })
    const layer = (i: number) => expectDefined(graph.getNode(nodes[i]))
    return { editor, layer, track: (i: number) => expectDefined(timeline(layer(i))) }
  })
  const { editor, layer, track } = projects[0]
  editor.updateNodeWithUndo(layer(2).id, {
    pluginData: saveTimeline(layer(2), [keys[0], { ...keys[1], ms: 1200 }])
  })
  expect(applyTiming(editor, layer(0).id, track(0), changed, true)).toBe(2)
  expect(track(1)[1].ms).toBe(700)
  expect(track(1)[0].x).toBe(-30)
  expect(track(1)[0].easing).toEqual([0.1, 0, 0.2, 1])
  expect(track(2)[1].ms).toBe(1200)
  expect(projects[1].track(0)[1].ms).toBe(300)
  await initCodec()
  const reopened = await parseFigFile((await exportFigFile(editor.graph)).slice().buffer)
  expect(
    linkedTiming(
      expectDefined(
        reopened.getChildren(reopened.getPages()[0].id).find((n) => n.name === 'Item -30')
      )
    )?.name
  ).toBe('Entry')
  editor.undo.undo()
  expect(track(0)[1].ms).toBe(300)
  expect(track(1)[1].ms).toBe(300)
  expect(track(2)[1].ms).toBe(1200)
  expect(() => readTiming(release.replace('300', '0'))).toThrow()
})
