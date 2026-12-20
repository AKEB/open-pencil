import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { getNodeOrThrow } from '@open-pencil/test-support/assert'

test('a lettering artist turns the nib, varies pressure and reuses the same outline after undo and .fig reopen', async () => {
  await initCodec()
  const s = createEditor()
  s.setTool('PENCIL')
  const ink = (angle: number) => {
    s.setPencilNib({ width: 20, ratio: 0.25, angle })
    s.pencilBegin(0, 0, 0.1)
    s.pencilAddPoint(30, 0, false, 0.5)
    s.pencilAddPoint(60, 0, false, 1)
    const id = s.pencilCommit()
    if (!id) throw new Error('Stroke lost')
    return getNodeOrThrow(s.graph, id)
  }
  const broad = ink(90)
  const fine = ink(0)
  expect(broad.height).toBeCloseTo(20)
  expect(fine.height).toBeCloseTo(5)
  expect(broad.fills).toHaveLength(1)
  const vertices = broad.vectorNetwork?.vertices ?? []
  expect(vertices.length).toBeGreaterThanOrEqual(6)
  const spread = (x: number) => {
    const ys = vertices.filter((v) => v.x === x).map((v) => v.y)
    expect(ys).toHaveLength(2)
    return Math.abs(ys[1] - ys[0])
  }
  expect(spread(0)).toBeLessThan(spread(30))
  expect(spread(30)).toBeLessThan(spread(60))
  s.undoAction()
  expect(s.graph.getNode(fine.id)).toBeFalsy()
  s.redoAction()
  const opened = await parseFigFile((await exportFigFile(s.graph)).slice().buffer)
  const shapes = opened.getChildren(opened.getPages()[0].id)
  expect(shapes).toHaveLength(2)
  expect(shapes[0].vectorNetwork?.vertices).toHaveLength(vertices.length)
  expect(s.readPencilNib(shapes[0])).toEqual({ width: 20, ratio: 0.25, angle: 90 })
  expect(s.readPencilNib(shapes[1])?.angle).toBe(0)
  expect(() => s.setPencilNib({ width: -5, ratio: 0.7, angle: 0 })).toThrow()
  s.setPencilNib(null)
  s.pencilBegin(0, 10)
  s.pencilAddPoint(45, 10)
  expect(getNodeOrThrow(s.graph, s.pencilCommit() ?? '').strokes).toHaveLength(1)
})

test('an asymmetric tip keeps its one-sided cut after a .fig handoff', async () => {
  await initCodec()
  const s = createEditor()
  const nib = { width: 20, ratio: 1, angle: 0, profile: [1, 0.2, 0.25, 0.2, 1, 1, 1, 1] }
  s.setTool('PENCIL')
  s.setPencilNib(nib)
  s.pencilBegin(0, 0, 1)
  s.pencilAddPoint(100, 0, false, 1)
  const stroke = getNodeOrThrow(s.graph, s.pencilCommit() ?? '')
  expect(stroke.height).toBeCloseTo(12.5)
  const file = await parseFigFile((await exportFigFile(s.graph)).slice().buffer)
  expect(s.readPencilNib(file.getChildren(file.getPages()[0].id)[0])).toEqual(nib)
  expect(() => s.setPencilNib({ ...nib, profile: [1] })).toThrow()
})

test('custom soft and firm pressure profiles survive reopening and produce the same second stroke', async () => {
  await initCodec()
  const s = createEditor()
  const nib = {
    width: 40,
    ratio: 1,
    angle: 0,
    profile: [1, 0.5, 1, 0.8, 0.6, 0.5, 0.5, 0.8],
    response: 2
  }
  const stroke = () => {
    s.setTool('PENCIL')
    s.pencilBegin(0, 0, 0.5)
    s.pencilAddPoint(30, 0, false, 0.5)
    s.pencilAddPoint(60, 0, false, 0.5)
    const id = s.pencilCommit()
    if (!id) throw new Error('Missing stroke')
    return getNodeOrThrow(s.graph, id).height
  }
  s.setPencilNib(nib)
  const firm = stroke()
  const graph = await parseFigFile((await exportFigFile(s.graph)).slice().buffer)
  const reopened = s.readPencilNib(graph.getChildren(graph.getPages()[0].id)[0])
  expect(reopened).toEqual(nib)
  s.setPencilNib({ ...nib, response: 0.5 })
  expect(stroke()).toBeGreaterThan(firm * 1.8)
  s.setPencilNib(reopened)
  expect(stroke()).toBeCloseTo(firm)
  expect(() => s.setPencilNib({ ...nib, response: 0 })).toThrow()
})
