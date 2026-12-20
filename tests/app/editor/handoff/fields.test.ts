import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { formRegions, asField } from '@/app/editor/handoff/fields'
import { offlineHTML } from '@/app/editor/handoff/offline'
import { encodeScrollKeys } from '@/app/editor/handoff/presentation'

test('a guest can type only inside explicitly enabled visible fields and receives neither editor labels nor text defaults', () => {
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, { width: 200, height: 400 })
  const group = g.createNode('FRAME', frame.id, { width: 200, height: 200, clipsContent: true })
  const rect = g.createNode('RECTANGLE', group.id, {
    x: 20,
    y: 40,
    width: 100,
    height: 20,
    name: 'Internal finance note'
  })
  expect(formRegions(g, frame)).toEqual([])
  g.updateNode(rect.id, { pluginData: asField(rect, true) })
  const fields = formRegions(g, frame)
  expect(fields).toEqual([{ x: 10, y: 10, w: 50, h: 5 }])
  const slide = encodeScrollKeys({ fields, links: [], image: 'data:image/png;base64,AA==' })
  expect(slide.fields).toEqual(fields)
  const html = offlineHTML([slide])
  expect(html).toContain('<input')
  expect(html).not.toContain(rect.name)
  expect(html).toContain('autocomplete="off"')
  g.updateNode(rect.id, { y: 195 })
  expect(formRegions(g, frame)).toEqual([])
  g.updateNode(rect.id, { y: 0 })
  g.updateNode(group.id, { visible: false })
  expect(formRegions(g, frame)).toEqual([])
  g.updateNode(group.id, { visible: true })
  g.updateNode(rect.id, { pluginData: asField(rect, false) })
  expect(formRegions(g, frame)).toEqual([])
})

test('a designer can reuse a field across steps without exporting private values or unsafe slot identifiers', () => {
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, { width: 320, height: 400 })
  const box = g.createNode('RECTANGLE', frame.id, { width: 230, height: 40 })
  g.updateNode(box.id, { pluginData: asField(box, true, 3) })
  const fields = formRegions(g, frame)
  expect(fields[0]?.slot).toBe(3)
  const slide = { fields, image: 'data:image/png;base64,AA==', links: [] }
  expect(offlineHTML([slide])).toContain('data-slot="3"')
  expect(encodeScrollKeys(slide).fields?.[0]).toEqual({ ...fields[0], slot: 3 })
  expect(JSON.stringify(encodeScrollKeys(slide))).not.toContain('private')
  expect(() =>
    offlineHTML([{ ...slide, fields: [{ x: 0, y: 0, w: 10, h: 10, slot: 33 }] }])
  ).toThrow()
  expect(() => asField(box, true, 0.5)).toThrow()
  g.updateNode(box.id, { pluginData: asField(box, false) })
  expect(formRegions(g, frame)).toEqual([])
})
