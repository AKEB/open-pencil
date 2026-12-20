import { test, expect } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { libraryImpact } from '@/app/editor/handoff/library-impact'
import { linkedCode, mappingTarget } from '@/app/editor/handoff/mapping'

test('renaming a prop flags only affected designs across pages and keeps the previous examples intact', () => {
  const graph = new SceneGraph(),
    page = graph.getPages()[0].id
  const components = ['Button', 'Field', 'Card'].map((layer) => ({
    layer,
    mapping: { version: 1, from: '@team/ui', name: layer, props: { label: '$name' } }
  }))
  const checkout = graph.addPage('Checkout')
  for (const { layer, mapping } of components) {
    const set = graph.createNode('COMPONENT_SET', page, { name: layer })
    for (const size of ['Small', 'Large']) {
      const master = graph.createNode('COMPONENT', set.id, { name: 'Size=' + size })
      const instance = graph.createNode('INSTANCE', checkout.id, {
        name: layer + size,
        componentId: master.id
      })
      const data = expectDefined(mappingTarget(graph, instance))
      for (const vue of [false, true]) {
        const code = linkedCode(JSON.stringify(mapping), data.values, vue)
        expect(code).toContain('from "@team/ui"')
        expect(code).toContain(layer + size)
      }
    }
  }
  const manifest = () => JSON.stringify({ version: 1, components })
  const old = manifest()
  Object.assign(components[0].mapping, { props: { caption: '$name' } })
  const affected = libraryImpact(graph, page, old, manifest())
  expect(
    affected
      .filter((a) => a.page === checkout.id)
      .map((a) => a.layer)
      .sort()
  ).toEqual(['ButtonLarge', 'ButtonSmall'])
  expect(affected.every((a) => a.reason === 'changed')).toBe(true)
  components[0].mapping.props.label = 'gone'
  expect(() => libraryImpact(graph, page, old, manifest())).toThrow()
  expect(libraryImpact(graph, page, old, old)).toEqual([])
})
