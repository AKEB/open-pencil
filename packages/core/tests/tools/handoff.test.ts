import { test, expect } from 'bun:test'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'

import { handoffReport } from '#core/tools/handoff'

test('handoff review includes missing targets without leaking unrelated plugin data or other pages', async () => {
  const g = new SceneGraph()
  const page = g.getPages()[0]
  g.createNode('FRAME', page.id, {
    prototypeStart: 'Shop',
    status: 'ready-for-dev',
    prototypeClick: 'not-found',
    pluginData: [
      { pluginId: 'other', key: 'note:a', value: 'secret' },
      {
        pluginId: 'mglabs-handoff',
        key: 'note:a',
        value: JSON.stringify({ text: 'top', category: '', pins: [] })
      }
    ]
  })
  g.createNode('FRAME', g.addPage('Other').id, { prototypeStart: 'secret' })
  const api = new FigmaAPI(g)
  const result = await handoffReport.execute(api, {})
  expect(result).toMatchObject({
    rows: [{ type: 'flow' }, { type: 'status' }, { type: 'broken' }, { type: 'note' }],
    nextOffset: null
  })
  expect(JSON.stringify(result)).not.toContain('secret')
  expect(await handoffReport.execute(api, { limit: 1 })).toMatchObject({ nextOffset: 1 })
})

test('B66–69 · release manager checks only the chosen screen before accepting handoff', async () => {
  const g = new SceneGraph()
  const page = g.getPages()[0]
  const review = g.createNode('FRAME', page.id, { name: 'Payment', status: 'ready-for-dev' })
  g.createNode('FRAME', page.id, { name: 'Other', status: 'ready-for-dev' })
  const api = new FigmaAPI(g)
  expect(await handoffReport.execute(api, { layerId: review.id, kind: 'status' })).toMatchObject({
    rows: [{ name: 'Payment', value: 'ready-for-dev' }],
    nextOffset: null
  })
  expect(await handoffReport.execute(api, { layerId: 'nonexistent' })).toMatchObject({ rows: [] })
})
