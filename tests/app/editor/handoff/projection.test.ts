import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { projection, saveProjection, cardHTML } from '@/app/editor/handoff/projection'
import { previewLayout, previewHit } from '@/app/editor/handoff/sandbox'
test('a designer saves a tilted product card and hands it off without publishing layer metadata', async () => {
  await initCodec()
  const { graph } = createEditor()
  const card = graph.createNode('FRAME', graph.getPages()[0].id, {
    name: 'Internal SKU',
    width: 280
  })
  const pose = { x: 15, y: -30, z: 20, pivotX: 25, pivotY: 65, depth: 3 }
  graph.updateNode(card.id, { pluginData: saveProjection(card, pose) })
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const restored = copy.getChildren(copy.getPages()[0].id)[0]
  expect(restored.width).toBe(280)
  expect(projection(restored)).toEqual(pose)
  const html = cardHTML('data:image/png;base64,AAAA', pose)
  expect(html).toContain('rotateX(15deg)')
  expect(html).not.toContain('Internal SKU')
  expect(() => cardHTML('https://example.org', pose)).toThrow()
  expect(() => cardHTML('data:image/png;base64,AAAA', { ...pose, depth: 0 })).toThrow()
})

test('a designer reopens a projected group, selects a nested product inside the mask and cannot pick the clipped corner', async () => {
  await initCodec()
  const { graph } = createEditor()
  const group = graph.createNode('GROUP', graph.getPages()[0].id, {
    name: 'Promo',
    width: 200,
    height: 200,
    x: 20,
    y: 20
  })
  const fill = {
    type: 'SOLID' as const,
    color: { r: 1, g: 0, b: 0, a: 1 },
    visible: true,
    opacity: 1
  }
  graph.createNode('ELLIPSE', group.id, { width: 200, height: 200, isMask: true, fills: [fill] })
  const contents = graph.createNode('FRAME', group.id, { width: 200, height: 200, name: 'Picture' })
  graph.createNode('RECTANGLE', contents.id, {
    width: 200,
    height: 200,
    name: 'Product',
    fills: [fill]
  })
  const angles = { x: 12, y: 35, z: 25, pivotX: 50, pivotY: 50, depth: 3 }
  graph.updateNode(group.id, { pluginData: saveProjection(group, angles) })
  const copy = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const root = copy.getChildren(copy.getPages()[0].id)[0]
  expect(projection(root)).toEqual(angles)
  const { scene } = previewLayout(copy, root.id, root.id, 320)
  const visible = scene.getNode(root.id)
  if (!visible) throw new Error('Missing projected group')
  const bounds = getAxisAlignedWorldBounds(visible, scene)
  expect(previewHit(scene, root.id, bounds, 0.5, 0.5)?.name).toBe('Product')
  expect(previewHit(scene, root.id, bounds, 0.02, 0.02)).toBeNull()
  expect(previewHit(scene, root.id, bounds, -1, 0.5)).toBeNull()
  expect(root.width).toBe(200)
})
