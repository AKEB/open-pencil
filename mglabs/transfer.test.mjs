import { expect, test } from 'bun:test'

import { strToU8, zipSync } from 'fflate'

import { SceneGraph } from '@open-pencil/scene-graph'

import { penpotImport, penpotExport, sketchImport } from './interchange.mjs'

test('a Penpot handoff keeps the four distinct corners and an editable label container', () => {
  const g = new SceneGraph()
  const radii = {
    independentCorners: true,
    topLeftRadius: 4,
    topRightRadius: 8,
    bottomRightRadius: 12,
    bottomLeftRadius: 16
  }
  const card = g.createNode('FRAME', g.getPages()[0].id, {
    name: 'Card',
    width: 160,
    height: 120,
    ...radii
  })
  g.createNode('RECTANGLE', card.id, {
    name: 'Tag',
    x: 9,
    y: 23,
    width: 48,
    height: 32,
    cornerRadius: 6
  })
  const { graph } = penpotImport(penpotExport(g, 'Board').bytes)
  const [copy] = graph.getChildren(graph.getPages()[0].id)
  expect(copy).toMatchObject(radii)
  expect(graph.getChildren(copy.id)[0]).toMatchObject({
    name: 'Tag',
    x: 9,
    y: 23,
    cornerRadius: 6,
    independentCorners: false
  })
})
test('two consecutive Sketch masks crop their own cards independently', () => {
  const layer = (x, mask) => ({
    _class: mask ? 'oval' : 'rectangle',
    name: String(x),
    frame: { x, y: 8, width: 40, height: 40 },
    hasClippingMask: mask
  })
  const data = (obj) => strToU8(JSON.stringify(obj))
  const { graph } = sketchImport(
    zipSync({
      'document.json': data({ _class: 'document', pages: [{ _ref: 'pages/page' }] }),
      'pages/page.json': data({
        _class: 'page',
        name: 'Catalog',
        layers: [layer(10, true), layer(12, false), layer(80, true), layer(85, false)]
      })
    })
  )
  const [first, mask, content] = graph.getChildren(graph.getPages()[0].id)
  expect(graph.getChildren(first.id).map((n) => [n.isMask, n.x])).toEqual([
    [true, 0],
    [false, 2]
  ])
  expect([first.x, mask.x, mask.isMask, content.x]).toEqual([10, 80, true, 85])
})
