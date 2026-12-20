import { test, expect } from 'bun:test'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

import { libraryAudit } from './approved-components.mjs'
import { variablesAPI } from './variables-api.mjs'

test('design lead sees adoption per approved brand without counting the master, hidden prototypes, or leaking layer text', async () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  graph.createCollection('Web')
  const core = graph.createNode('COMPONENT', page, {
    name: 'Private name',
    librarySource: {
      identity: { libraryId: 'web', assetKey: 'button', revisionId: 'r1' },
      sourceNodeId: '1:7',
      readOnly: true
    }
  })
  const legacy = graph.createNode('COMPONENT', page, {
    name: 'Secret',
    librarySource: {
      identity: { libraryId: 'old', assetKey: 'button', revisionId: 'r1' },
      sourceNodeId: '1:7',
      readOnly: true
    }
  })
  const hidden = graph.createNode('FRAME', page, { visible: false })
  graph.createInstance(core.id, page)
  graph.createInstance(core.id, page)
  graph.createInstance(core.id, hidden.id)
  graph.createInstance(core.id, legacy.id)
  const wrong = graph.createInstance(legacy.id, page)
  const policy = JSON.stringify([
    { key: 'web', name: 'Web', components: ['button', 'badge'] },
    { key: 'mobile', name: 'Mobile', components: ['button'] }
  ])
  await initCodec()
  const reopened = await parseFigFile((await exportFigFile(graph)).slice().buffer)
  const audit = libraryAudit(reopened, policy)
  expect(audit.report.total).toBe(3)
  expect(audit.report.approved).toBe(2)
  expect(audit.report.libraries[0].counts).toEqual([
    { key: 'button', instances: 2 },
    { key: 'badge', instances: 0 }
  ])
  expect(audit.report.libraries[1].instances).toBe(0)
  expect(audit.issues).toEqual([{ id: wrong.id, reason: 'unapproved-library' }])
  const token = crypto.randomUUID()
  const origin = 'https://internal.invalid'
  const api = variablesAPI(graph, ['Web'], origin, () => token, policy)
  const path = origin + '/api/v1/libraries/usage'
  expect(api.fetch(new Request(path)).status).toBe(401)
  const stats = await api
    .fetch(new Request(path, { headers: { authorization: 'Bearer ' + token } }))
    .json()
  expect(stats).toEqual(audit.report)
  expect(JSON.stringify(stats)).not.toContain(wrong.id)
  expect(JSON.stringify(stats)).not.toContain('Private')
})
test('approval must match both library and component; ambiguous or empty policy cannot silently pass', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const node = graph.createNode('COMPONENT', page, {
    librarySource: {
      identity: { libraryId: 'brand', assetKey: 'legacy', revisionId: 'r1' },
      sourceNodeId: '1:7',
      readOnly: true
    }
  })
  graph.createInstance(node.id, page)
  const item = { key: 'brand', name: 'Brand', components: ['current'] }
  expect(libraryAudit(graph, JSON.stringify([item])).issues[0].reason).toBe('unapproved-component')
  expect(() => libraryAudit(graph, JSON.stringify([item, item]))).toThrow()
  expect(() => libraryAudit(graph, '[]')).toThrow()
})

test('a design lead compares approved snapshots across two brands, detects stale instances and never shares filenames', async () => {
  const { portfolio } = await import('./adoption.mjs')
  const policy = JSON.stringify([
    { key: 'north', name: 'North', revision: 'r2', components: ['buy'] },
    { key: 'south', name: 'South', revision: 'r1', components: ['buy'] }
  ])
  function snapshot(libraryId, revisionId) {
    const g = new SceneGraph()
    const page = g.getPages()[0].id
    const node = g.createNode('COMPONENT', page, {
      librarySource: {
        identity: { libraryId, assetKey: 'buy', revisionId },
        sourceNodeId: '1:1',
        readOnly: true
      }
    })
    g.createInstance(node.id, page)
    return g
  }
  const files = new Map([
    ['private', snapshot('north', 'r1')],
    ['next', snapshot('north', 'r2')],
    ['secret', snapshot('south', 'r1')]
  ])
  const list = [
    { date: '2026-10-30', files: ['private'] },
    { date: '2026-11-01', files: ['next', 'secret'] }
  ]
  await initCodec()
  const fetchGraph = async (path) =>
    parseFigFile((await exportFigFile(files.get(path))).slice().buffer)
  const report = await portfolio(JSON.stringify(list), policy, fetchGraph)
  expect(report[0].stale).toBe(1)
  expect(report[0].approved).toBe(0)
  expect(report[1].stale).toBe(0)
  expect(report[1].approved).toBe(2)
  expect(report[1].libraries.map((x) => x.instances)).toEqual([1, 1])
  expect(JSON.stringify(report)).not.toMatch(/private|secret|next/)
  for (const plan of [
    [...list].reverse(),
    [{ date: '2026-11-01', files: ['next', 'next'] }],
    [{ date: '2026-02-30', files: ['next'] }]
  ])
    await expect(portfolio(JSON.stringify(plan), policy, fetchGraph)).rejects.toThrow()
  const origin = 'https://example.invalid',
    token = crypto.randomUUID()
  const source = snapshot('north', 'r2')
  source.createCollection('Public')
  const api = variablesAPI(source, ['Public'], origin, () => token, policy, report)
  const url = origin + '/api/v1/libraries/history'
  expect(api.fetch(new Request(url)).status).toBe(401)
  const request = new Request(url, { headers: { authorization: 'Bearer ' + token } })
  expect(await api.fetch(request).json()).toEqual(report)
  expect(variablesAPI(source, ['Public'], origin, () => token, policy).fetch(request).status).toBe(
    404
  )
})
