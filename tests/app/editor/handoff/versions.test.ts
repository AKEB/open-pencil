import { test, expect } from 'bun:test'

import { createEditor, ReadOnlyDocumentError } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { expectDefined } from '@open-pencil/test-support/assert'

import { anchors, dimension, links, measures, measureOptions } from '@/app/editor/handoff/measure'
import { snapshot, compare, baseline } from '@/app/editor/handoff/versions'

test('inspect allows author metadata only, gaps follow geometry, deletion and undo', () => {
  const editor = createEditor(),
    g = editor.graph,
    page = g.getPages()[0].id
  const a = g.createNode('RECTANGLE', page, { width: 40, height: 60 }),
    b = g.createNode('RECTANGLE', page, { x: 80 })
  editor.startInspect()
  expect(() => editor.updateNodeWithUndo(a.id, { x: 50 })).toThrow(ReadOnlyDocumentError)
  editor.writeHandoff([
    { id: b.id, key: 'anchor', value: 'b' },
    { id: a.id, key: 'measures', value: '[{"kind":"x","target":"b"}]' }
  ])
  const gap = () =>
    dimension(g, a, measures(a)[0], anchors(g, page, editor.state.sceneVersion))?.value
  expect(gap()).toBe(40)
  editor.leaveCanvasView()
  editor.updateNodeWithUndo(b.id, { x: 110 })
  expect(gap()).toBe(70)
  editor.select([b.id])
  editor.deleteSelected()
  expect(gap()).toBeUndefined()
  editor.undoAction()
  expect(gap()).toBe(70)
  editor.setReadOnly(true)
  editor.startInspect()
  expect(() => editor.writeHandoff([{ id: a.id, key: 'links', value: '[]' }])).toThrow(
    ReadOnlyDocumentError
  )
})
test('completed frame and baseline reopen after two saves with links and dimensions', async () => {
  await initCodec()
  const e = createEditor(),
    g = e.graph,
    page = g.getPages()[0].id
  const f = g.createNode('FRAME', page, {
    width: 250,
    height: 160,
    name: 'Handoff',
    status: 'completed'
  })
  const a = g.createNode('RECTANGLE', f.id, { width: 30, height: 30, name: 'First' })
  const b = g.createNode('RECTANGLE', f.id, { x: 100, name: 'Second' })
  const { layers, markers } = snapshot(g, f)
  const saved = {
    layers,
    image: 'data:image/png;base64,AAAA',
    author: 'QA',
    version: 'a',
    date: '2026-01-01'
  }
  e.writeHandoff([
    ...markers,
    { id: f.id, key: 'baseline', value: JSON.stringify(saved) },
    {
      id: a.id,
      key: 'links',
      value: JSON.stringify([
        { label: 'Task', url: 'https://example.org' },
        { label: 'Bad', url: ['javascript', 'bad'].join(':') }
      ])
    },
    {
      id: a.id,
      key: 'measures',
      value: JSON.stringify([
        { kind: 'x', target: layers[2].key },
        { kind: 'y', edge: 'end', target: layers[2].key }
      ])
    }
  ])
  expect(compare(layers, snapshot(g, f).layers)).toEqual([])
  g.updateNode(a.id, { x: 20, name: 'Moved' })
  g.deleteNode(b.id)
  g.createNode('RECTANGLE', f.id, { name: 'Added' })
  const diff = compare(layers, snapshot(g, f).layers)
  expect(diff.map((c) => c.kind)).toEqual(
    expect.arrayContaining(['removed', 'added', 'moved', 'properties'])
  )
  const first = await parseFigFile((await exportFigFile(g)).slice().buffer)
  first.createNode('RECTANGLE', first.getPages()[0].id)
  const second = await parseFigFile((await exportFigFile(first)).slice().buffer)
  const root = expectDefined(
    second.getChildren(second.getPages()[0].id).find((n) => n.name === 'Handoff')
  )
  expect(root.status).toBe('completed')
  expect(baseline(root)).toEqual(saved)
  const child = second.getChildren(root.id)[0]
  expect(links(child)).toHaveLength(1)
  expect(measures(child)).toEqual([
    { kind: 'x', target: layers[2].key },
    { kind: 'y', edge: 'end', target: layers[2].key }
  ])
  expect(
    compare(layers, snapshot(second, root).layers).filter((c) => c.kind === 'removed')
  ).toHaveLength(1)
})

test('matches only a unique historical anchor and distinguishes reordered siblings', async () => {
  const { previousLayer } = await import('@/app/editor/handoff/revision')
  const { graph } = createEditor()
  const parent = graph.createNode('FRAME', graph.getPages()[0].id)
  const pluginData = [{ pluginId: 'mglabs-handoff', key: 'anchor', value: 'stable' }]
  const node = graph.createNode('RECTANGLE', parent.id, { name: 'Card', pluginData })
  graph.createNode('RECTANGLE', parent.id, { name: 'Badge' })
  const { layers } = snapshot(graph, parent)
  expect(compare(layers, [layers[0], layers[2], layers[1]]).every((c) => c.kind === 'order')).toBe(
    true
  )
  expect(compare(layers, [layers[0], layers[2], layers[1]])).toHaveLength(2)
  const old = createEditor().graph
  old.createNode('RECTANGLE', old.getPages()[0].id, { name: 'Card' })
  expect(() => previousLayer(old, node)).toThrow('absent')
  const earlier = old.createNode('RECTANGLE', old.getPages()[0].id, { name: 'Renamed', pluginData })
  expect(previousLayer(old, node).id).toBe(earlier.id)
  old.createNode('RECTANGLE', old.getPages()[0].id, { pluginData })
  expect(() => previousLayer(old, node)).toThrow('ambiguous')
})

import { reviewChanges } from '@/app/editor/handoff/review'

test('a newer edit remains visible to reviewers after an old baseline is restored, without changing delivery status', () => {
  const editor = createEditor(),
    g = editor.graph
  for (const status of ['ready-for-dev', 'completed']) {
    const frame = g.createNode('FRAME', g.getPages()[0].id, { status })
    const child = g.createNode('RECTANGLE', frame.id, { width: 50 })
    const save = () =>
      JSON.stringify({
        version: crypto.randomUUID(),
        date: new Date().toISOString(),
        author: 'Designer',
        image: 'data:image/png;base64,AA==',
        layers: snapshot(g, frame).layers
      })
    const first = save()
    const approve = (value: string) =>
      editor.writeHandoff([{ id: frame.id, key: 'baseline', value }])
    approve(first)
    expect(reviewChanges(g, frame, false)).toBeUndefined()
    g.updateNode(child.id, { width: 51 })
    const second = save()
    g.updateNode(child.id, { width: 52 })
    approve(second)
    expect(reviewChanges(g, frame, false)).toMatchObject({ count: 1, baselineAuthor: 'Designer' })
    expect(frame.status).toBe(status)
    expect(reviewChanges(g, frame, true)).toBeUndefined()
    approve(save())
    expect(reviewChanges(g, frame, false)).toBeUndefined()
  }
})

test('T174 T175 T220 | compare two versions, pan and zoom together, fade to baseline and return side by side', async () => {
  const { comparisonView } = await import('@/app/editor/handoff/versions')
  const pair = (overlay: boolean, percent: number) =>
    comparisonView(1000, 500, 2, 30, -40, overlay, percent)
  const [left, right] = pair(false, 10)
  expect(left.style).toEqual({})
  expect(left.box).toBe(right.box)
  const coords = left.box.split(' ').map(Number)
  for (const [i, n] of [250, 70, 560, 280].entries()) expect(coords[i]).toBeCloseTo(n, 5)
  const [base, current] = pair(true, 36)
  expect(base.style.opacity).toBe(1)
  expect(current.style.opacity).toBe(0.36)
  expect(base.style.gridArea).toBe(current.style.gridArea)
  expect(pair(true, 0)[1].style.opacity).toBe(0)
  expect(pair(false, 0)[1]).toEqual(right)
})

test('edge dimensions follow both sibling bounds in either order, including flush edges', () => {
  const { graph: g } = createEditor()
  const frame = g.createNode('FRAME', g.getPages()[0].id, { x: 500, y: 700 })
  const bg = g.createNode('RECTANGLE', frame.id, { x: 30, y: 23, width: 797, height: 483 })
  const red = g.createNode('RECTANGLE', frame.id, { x: 62, y: 62, width: 247, height: 68 })
  function read(a: typeof red, b: typeof red) {
    const targets = new Map([[b.id, [b]]])
    return measureOptions(g, a, b).map((m) => dimension(g, a, { ...m, target: b.id }, targets))
  }
  const lines = read(red, bg)
  expect(lines.map((d) => d?.value)).toEqual([32, 518, 39, 376])
  expect(lines[0]?.from).toEqual({ x: 530, y: 796 })
  expect(lines[2]?.to).toEqual({ x: 685.5, y: 762 })
  expect(read(bg, red)).toEqual(lines)
  g.updateNode(red.id, { x: 30, y: 25.25 })
  expect(read(red, bg).map((d) => d?.value)).toEqual([0, 550, 2.25, 412.75])
  g.updateNode(red.id, { x: 837 })
  expect(read(red, bg).map((d) => d?.value)).toEqual([10, 0])
})

test('a saved gap excludes its own layer and never guesses among multiple copies', () => {
  const { graph: g } = createEditor()
  const page = g.getPages()[0].id
  const pluginData = [{ pluginId: 'mglabs-handoff', key: 'anchor', value: 'shared' }]
  const rect = (y: number) =>
    g.createNode('RECTANGLE', page, { name: 'Rectangle 3', y, width: 247, height: 68, pluginData })
  const first = rect(55)
  const gap = (targetId?: string) =>
    dimension(g, first, { kind: 'y', target: 'shared', targetId }, anchors(g, page))?.value
  expect(gap()).toBeUndefined()
  const second = rect(164)
  expect(gap()).toBe(41)
  const third = rect(230)
  expect(gap()).toBeUndefined()
  expect(gap(second.id)).toBe(41)
  expect(gap(third.id)).toBe(107)
  expect(gap(first.id)).toBeUndefined()
  g.deleteNode(second.id)
  expect(gap(second.id)).toBeUndefined()
})
