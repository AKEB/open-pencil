import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { retouch, sameMaterial } from '@/app/editor/handoff/retouch'
test('a designer previews a non-destructive adjustment, finds only permitted matches and restores original photo settings', () => {
  const editor = createEditor(),
    g = editor.graph,
    page = g.getPages()[0].id
  const make = (parent: string) =>
    g.createNode('RECTANGLE', parent, {
      fills: [
        {
          type: 'IMAGE',
          imageHash: 'asset',
          filters: { temperature: 0.25 },
          color: { r: 1, g: 1, b: 1, a: 1 },
          visible: true,
          opacity: 1
        }
      ]
    })
  const selected = make(page),
    other = make(page)
  make(g.createNode('FRAME', page, { visible: false }).id)
  make(g.createNode('FRAME', page, { locked: true }).id)
  expect(sameMaterial(g, page, selected.id)).toEqual([other.id])
  const change = (obj: object) => retouch(g, page, selected.id, JSON.stringify(obj))
  const settings = { exposure: 0.35, contrast: 0.1, saturation: -0.2 }
  expect(() => change({ ...settings, script: 'run' })).toThrow()
  expect(() => change({ ...settings, contrast: 2 })).toThrow()
  const patch = change(settings)
  expect(selected.fills[0].filters).toEqual({ temperature: 0.25 })
  editor.updateNodeWithUndo(selected.id, patch)
  expect(g.getNode(selected.id)?.fills[0].filters).toEqual({ ...settings, temperature: 0.25 })
  expect(other.fills[0].filters).toEqual({ temperature: 0.25 })
  editor.undo.undo()
  expect(g.getNode(selected.id)?.fills[0].filters).toEqual({ temperature: 0.25 })
  expect(g.getNode(selected.id)?.fills[0].imageHash).toBe('asset')
})

test('the campaign owner can recolor a matching set of badges in one undo, leaving locked and unrelated badges untouched', async () => {
  const { paintBatch } = await import('@/app/editor/handoff/retouch')
  const editor = createEditor(),
    g = editor.graph,
    page = g.getPages()[0].id
  const badge = (r: number, locked = false) =>
    g.createNode('RECTANGLE', page, {
      locked,
      fills: [{ type: 'SOLID', color: { r, g: 0, b: 0, a: 1 }, opacity: 0.75, visible: true }]
    })
  const source = badge(0),
    other = badge(0),
    skip = badge(1),
    locked = badge(0, true)
  const input = JSON.stringify({ hex: '#ff0000', end: '#0000ff' })
  const patches = paintBatch(g, page, source.id, input)
  expect(patches.map((p) => p.id)).toEqual([source.id, other.id])
  editor.undo.runBatch('Offer badges', () => {
    for (const { id, patch } of patches) editor.updateNodeWithUndo(id, patch)
  })
  expect(g.getNode(other.id)?.fills[0]).toMatchObject({
    type: 'GRADIENT_LINEAR',
    opacity: 0.75,
    gradientStops: [
      { position: 0, color: { r: 1 } },
      { position: 1, color: { b: 1 } }
    ]
  })
  for (const item of [skip, locked]) expect(g.getNode(item.id)?.fills[0].type).toBe('SOLID')
  editor.undo.undo()
  for (const item of [source, other]) expect(g.getNode(item.id)?.fills[0].type).toBe('SOLID')
  expect(() => paintBatch(g, page, source.id, '{"hex":"#000000","end":"javascript:"}')).toThrow()
})

test('a photographer can revise, reorder, bypass and reuse a recipe without touching the original image', async () => {
  const { recipe, photoSettings, storedRecipe } = await import('@/app/editor/handoff/retouch')
  const editor = createEditor(),
    g = editor.graph,
    page = g.getPages()[0].id
  const make = () =>
    g.createNode('RECTANGLE', page, {
      fills: [
        {
          type: 'IMAGE',
          imageHash: 'raw',
          filters: { temperature: 0.5 },
          visible: true,
          opacity: 1,
          color: { r: 1, g: 1, b: 1, a: 1 }
        }
      ]
    })
  const first = make(),
    second = make()
  const base = { exposure: 0.8, contrast: 0, saturation: 0 }
  const light = { channel: 'exposure', amount: 0.5, enabled: true }
  const dark = { ...light, amount: -0.5 }
  const json = JSON.stringify({ base, steps: [light, dark] })
  expect(photoSettings(recipe(json)).exposure).toBe(0.5)
  expect(
    photoSettings(recipe(JSON.stringify({ base, steps: [dark, light] }))).exposure
  ).toBeCloseTo(0.8)
  expect(
    photoSettings(recipe(JSON.stringify({ base, steps: [{ ...light, enabled: false }, dark] })))
      .exposure
  ).toBeCloseTo(0.3)
  expect(() =>
    recipe(JSON.stringify({ base, steps: Array.from({ length: 21 }, () => light) }))
  ).toThrow()
  expect(() => recipe(JSON.stringify({ base, steps: [{ ...light, channel: 'url' }] }))).toThrow()
  editor.undo.runBatch('Campaign', () => {
    for (const n of [first, second]) editor.updateNodeWithUndo(n.id, retouch(g, page, n.id, json))
  })
  for (const n of [first, second]) {
    const node = g.getNode(n.id)
    if (!node) throw new Error('Lost original')
    expect(node.fills[0].filters?.temperature).toBe(0.5)
    expect(node.fills[0].imageHash).toBe('raw')
    expect(storedRecipe(node)).toEqual(recipe(json))
  }
  editor.undo.undo()
  expect(g.getNode(first.id)?.fills[0].filters?.exposure).toBeUndefined()
  expect(g.getNode(second.id)?.fills[0].filters?.exposure).toBeUndefined()
})

test('a colleague reopening the edited file can still change the steps without flattening the photo', async () => {
  const { storedRecipe } = await import('@/app/editor/handoff/retouch')
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { computeImageHash } = await import('@open-pencil/scene-graph/images')
  const { toUint8Array } = await import('js-base64')
  await initCodec()
  const g = createEditor().graph,
    page = g.getPages()[0].id
  const bytes = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=='
  )
  const imageHash = computeImageHash(bytes)
  g.images.set(imageHash, bytes)
  const node = g.createNode('RECTANGLE', page, {
    name: 'Product',
    fills: [
      { type: 'IMAGE', imageHash, visible: true, opacity: 1, color: { r: 1, g: 1, b: 1, a: 1 } }
    ]
  })
  const plan = {
    base: { exposure: 0, contrast: 0, saturation: 0 },
    steps: [{ channel: 'saturation' as const, amount: 0.3, enabled: true }]
  }
  g.updateNode(node.id, retouch(g, page, node.id, JSON.stringify(plan)))
  const out = await parseFigFile((await exportFigFile(g)).slice().buffer)
  const product = out.getChildren(out.getPages()[0].id).find((n) => n.name === 'Product')
  if (!product) throw new Error('Missing product')
  expect(product.fills[0].filters?.saturation).toBeCloseTo(0.3)
  expect(storedRecipe(product)).toEqual(plan)
})

test('a presenter retouches one copy on a slide, reopens the export and undoes without changing the other copy', async () => {
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { parseFigFile, exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { createDocumentGraph } = await import('@open-pencil/core')
  const { createSlide, slideRows } = await import('@open-pencil/scene-graph/slides')
  const { computeImageHash } = await import('@open-pencil/scene-graph/images')
  const { toUint8Array } = await import('js-base64')
  const bytes = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  await initCodec()
  const graph = createDocumentGraph('slides', 'light')
  const editor = createEditor({ graph })
  const page = graph.getPages()[0].id
  const first = slideRows(graph, page)[0][0]
  if (!first.parentId) throw new Error('Missing row')
  const second = createSlide(graph, first.parentId)
  const hash = computeImageHash(bytes)
  graph.images.set(hash, bytes)
  const [a, b] = [first, second].map((n) =>
    graph.createNode('RECTANGLE', n.id, {
      name: 'Product',
      fills: [
        {
          type: 'IMAGE',
          imageHash: hash,
          color: { r: 1, g: 1, b: 1, a: 1 },
          visible: true,
          opacity: 1
        }
      ]
    })
  )
  const raw = JSON.stringify({ exposure: 0.25, contrast: 0.1, saturation: -0.5 })
  editor.select([a.id])
  editor.updateNodeWithUndo(a.id, retouch(graph, page, a.id, raw), 'Retouch slide photo')
  expect(b.fills[0].filters?.exposure ?? 0).toBe(0)
  const saved = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const copies = slideRows(saved, saved.getPages()[0].id)
    .flat()
    .map((s) => saved.getChildren(s.id).find((n) => n.name === 'Product'))
  expect(copies[0]?.fills[0].filters?.exposure).toBeCloseTo(0.25)
  expect(copies[1]?.fills[0].filters?.exposure ?? 0).toBe(0)
  editor.undo.undo()
  expect(a.fills[0].filters?.exposure ?? 0).toBe(0)
  expect(graph.images.get(hash)).toEqual(bytes)
})
