import { test, expect } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { inspectWidget, dimensions } from '@/app/editor/handoff/inspector-widget'
test('a reviewer shares selected geometry without exporting sibling content, notes or document access', () => {
  const g = new SceneGraph()
  const n = g.createNode('RECTANGLE', g.getPages()[0].id, {
    name: 'Card',
    width: 320,
    height: 80,
    pluginData: [{ pluginId: 'mglabs-handoff', key: 'note:secret', value: 'Internal only' }]
  })
  g.createNode('TEXT', g.getPages()[0].id, { text: 'Hidden' })
  const data = inspectWidget(g, n, dimensions)
  expect(data.fields[0]).toEqual({ key: 'width', value: '320px' })
  expect(JSON.stringify(data)).not.toMatch(/Hidden|Internal only/)
  for (const change of [
    { permission: 'write' },
    { script: 'while(true){}' },
    { fields: ['pluginData'] },
    { version: 2 }
  ]) {
    expect(() =>
      inspectWidget(g, n, JSON.stringify({ ...JSON.parse(dimensions), ...change }))
    ).toThrow()
  }
  expect(n.width).toBe(320)
})
