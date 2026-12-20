import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { expectDefined } from '@open-pencil/test-support/assert'

import { bindTransitions } from '@/app/editor/handoff/click-timing'
import { placeClip, clips, composition } from '@/app/editor/handoff/composition'
import { readTiming, timingPayload } from '@/app/editor/handoff/timing'

const draft = [
  { ms: 0, x: -50, y: 0, opacity: 0 },
  { ms: 600, x: 0, y: 0, opacity: 1 }
]
test('a producer staggers a headline, price and badge, moves the price and undoes it without changing artwork', async () => {
  await initCodec()
  const editor = createEditor()
  const { graph: g } = editor
  const frame = g.createNode('FRAME', editor.state.currentPageId, { width: 400, height: 300 })
  const layers = ['Headline', 'Price', 'Badge'].map((name) =>
    g.createNode('RECTANGLE', frame.id, { name, x: 100, width: 80, height: 60 })
  )
  for (const [i, node] of layers.entries()) placeClip(editor, frame.id, node.id, i * 200, draft)
  const view = composition(g, frame.id)
  const sample = (ms: number) =>
    view
      .seek(ms)
      .getChildren(frame.id)
      .map((n) => [n.x, n.opacity])
  const early = sample(300)
  expect(early[0]).toEqual([80, 0.5])
  expect(early[1][0]).toBeCloseTo(100 - (40 * 5) / 6)
  expect(early[1][1]).toBeCloseTo(1 / 6)
  expect(early[2]).toEqual([60, 0])
  expect(sample(1200)).toEqual([
    [100, 1],
    [100, 1],
    [100, 1]
  ])
  expect(g.getChildren(frame.id).map((n) => n.x)).toEqual([100, 100, 100])
  placeClip(editor, frame.id, layers[1].id, 700, draft)
  expect(composition(g, frame.id).duration).toBe(1300)
  expect(composition(g, frame.id).seek(700).getNode(layers[1].id)?.opacity).toBe(0)
  editor.undoAction()
  expect(clips(g, frame.id).map((c) => c.start)).toEqual([0, 200, 400])
  const copy = await parseFigFile((await exportFigFile(g)).slice().buffer)
  const root = expectDefined(copy.getChildren(copy.getPages()[0].id).at(0))
  expect(clips(copy, root.id).map((c) => c.start)).toEqual([0, 200, 400])
  expect(
    composition(copy, root.id)
      .seek(700)
      .getChildren(root.id)
      .map((n) => n.opacity)
  ).toEqual([1, 5 / 6, 0.5])
  expect(() => placeClip(editor, frame.id, layers[1].id, 29999, draft)).toThrow()
  editor.setReadOnly(true)
  expect(() => placeClip(editor, frame.id, layers[1].id, 100, draft)).toThrow()
})
test('a designer updates linked prototype clicks, keeps local feedback timing and reopens the saved rule', async () => {
  await initCodec()
  const editor = createEditor()
  const g = editor.graph
  const page = editor.state.currentPageId
  const end = g.createNode('FRAME', page)
  const frames = ['Home', 'Checkout', 'Fast'].map((name) =>
    g.createNode('FRAME', page, {
      name,
      prototypeClick: end.id,
      prototypeMotion: { motion: 'DISSOLVE', duration: 200, easing: 'LINEAR' }
    })
  )
  const rule = readTiming(timingPayload('Enter', draft))
  for (const frame of frames) bindTransitions(editor, frame.id, rule, false)
  editor.updateNodeWithUndo(frames[2].id, {
    prototypeMotion: { motion: 'DISSOLVE', duration: 100, easing: 'LINEAR' }
  })
  const next = readTiming(
    timingPayload('Enter', [
      { ...draft[0], easing: [0.2, 0, 0.8, 1] },
      { ...draft[1], ms: 800 }
    ])
  )
  expect(bindTransitions(editor, frames[0].id, next, true)).toBe(2)
  const durations = () => frames.map((n) => g.getNode(n.id)?.prototypeMotion?.duration)
  expect(durations()).toEqual([800, 800, 100])
  editor.undoAction()
  expect(durations()).toEqual([600, 600, 100])
  editor.redoAction()
  const copy = await parseFigFile((await exportFigFile(g)).slice().buffer)
  const reopened = copy.getChildren(copy.getPages()[0].id).find((n) => n.name === 'Checkout')
  expect(reopened?.prototypeMotion?.duration).toBeCloseTo(800)
  expect(reopened?.prototypeMotion?.easing).toBe('CUSTOM_CUBIC')
  expect(reopened?.pluginData.some((p) => p.key === 'transition-rule')).toBe(true)
})
