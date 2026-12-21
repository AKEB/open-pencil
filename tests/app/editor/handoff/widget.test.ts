import { test, expect } from 'bun:test'

import { fromUint8Array } from 'js-base64'

import { SceneGraph } from '@open-pencil/scene-graph'

import { widgetForTask } from '@/app/editor/handoff/custom-widget'
import { inspectWidget, dimensions } from '@/app/editor/handoff/inspector-widget'
import {
  verifiedCatalog,
  approvedTeamWidget,
  updateSubscription,
  subscriptions
} from '@/app/editor/handoff/widget-catalog'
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

test('a publisher upgrades a signed inspector, requires fresh consent, and revokes the old revision even after reinstall', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  if (!('publicKey' in pair)) throw new Error('Need signing pair')
  const key = fromUint8Array(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  const manifest = JSON.parse(widgetForTask('Покажи площадь'))
  async function publish(revision: number) {
    const payload = JSON.stringify([{ id: 'area', name: 'Area', revision, manifest }])
    const signature = await crypto.subtle.sign(
      'Ed25519',
      pair.privateKey,
      new TextEncoder().encode(payload)
    )
    return JSON.stringify({ payload, signature: fromUint8Array(new Uint8Array(signature)) })
  }
  const v1 = await publish(1)
  const before = await verifiedCatalog(v1, key, '[]')
  const team = { name: 'area@1', content: JSON.stringify(manifest) }
  expect(approvedTeamWidget(before, team)).toBe(true)
  expect(approvedTeamWidget(before, { ...team, name: 'area@2' })).toBe(false)
  expect(
    approvedTeamWidget(before, { ...team, content: widgetForTask('Покажи отношение сторон') })
  ).toBe(false)
  expect(approvedTeamWidget(before, { ...team, content: 'bad' })).toBe(false)
  const approved = updateSubscription(before, null, 'area', true)
  expect(subscriptions(before, approved)).toHaveLength(1)
  const next = await verifiedCatalog(await publish(2), key, '["area@1"]')
  expect(subscriptions(next, approved)).toHaveLength(0)
  const denied = await verifiedCatalog(v1, key, '["area@1"]')
  expect(approvedTeamWidget(denied, team)).toBe(false)
  expect(() => updateSubscription(denied, approved, 'area', true)).toThrow()
  await expect(verifiedCatalog(v1.replace('Area', 'Other'), key, '[]')).rejects.toThrow()
  const graph = new SceneGraph()
  const layer = graph.createNode('FRAME', graph.getPages()[0].id, { width: 320, height: 240 })
  expect(inspectWidget(graph, layer, next[0].manifest).fields.at(-1)).toEqual({
    key: 'Area',
    value: '76800'
  })
  expect(() =>
    inspectWidget(graph, layer, JSON.stringify({ ...manifest, fields: ['width'] }))
  ).toThrow()
  expect(() =>
    inspectWidget(
      graph,
      layer,
      JSON.stringify({ ...manifest, program: { label: 'Bad', operations: ['fetch'] } })
    )
  ).toThrow()
})

test('a QA author sets a minimum touch target, a reviewer sees the small side fail and the corrected layer pass, undeclared inputs are refused', () => {
  const g = new SceneGraph()
  const button = g.createNode('FRAME', g.getPages()[0].id, {
    name: 'Order',
    width: 130,
    height: 39
  })
  const rules = widgetForTask('Область нажатия 44px')
  const report = () =>
    inspectWidget(g, button, rules)
      .fields.slice(-2)
      .map((row) => row.value)
  expect(report()).toEqual(['PASS', 'FAIL'])
  g.updateNode(button.id, { height: 44 })
  expect(report()).toEqual(['PASS', 'PASS'])
  expect(() =>
    inspectWidget(g, button, JSON.stringify({ ...JSON.parse(rules), fields: ['width'] }))
  ).toThrow()
})
