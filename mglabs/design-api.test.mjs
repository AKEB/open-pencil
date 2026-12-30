import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA, pluginDataEntry } from '@open-pencil/scene-graph/plugin-data'

import { snapshot } from '@/app/editor/handoff/versions'

import { designAPI } from './design-api.mjs'

async function fixture(run) {
  await initCodec()
  const dir = await mkdtemp(join(tmpdir(), 'design-service-'))
  const g = new SceneGraph()
  const frame = g.createNode('FRAME', g.getPages()[0].id, {
    width: 240,
    name: 'Basket',
    status: 'READY_FOR_DEV'
  })
  g.createNode('RECTANGLE', frame.id, { width: 20, name: 'Badge' })
  const when = '2026-02-04T09:00:00.000Z'
  const old = {
    version: 'review',
    author: 'Design',
    date: when,
    image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
    layers: snapshot(g, frame).layers
  }
  const root = g.getNode(g.rootId)
  const comment = {
    id: crypto.randomUUID(),
    pageId: g.getPages()[0].id,
    nodeId: frame.id,
    author: 'QA',
    text: 'Increase margin',
    createdAt: when,
    replies: []
  }
  g.updateNode(root.id, {
    pluginData: [
      ...root.pluginData,
      pluginDataEntry(OPEN_PENCIL_PLUGIN_DATA.comments, [
        comment,
        { ...comment, id: crypto.randomUUID(), text: 'deleted note', deleted: true }
      ])
    ]
  })
  const set = (key, obj) =>
    g.updateNode(frame.id, {
      pluginData: [
        ...g.getNode(frame.id).pluginData,
        { pluginId: 'mglabs-handoff', key, value: JSON.stringify(obj) }
      ]
    })
  set('baseline', old)
  set('measures', [{ kind: 'width' }])
  set('note:a', { text: 'Spacing', category: 'ui', pins: ['geometry/width'] })
  const keys = {
    viewer: crypto.randomUUID(),
    reader: crypto.randomUUID(),
    publisher: crypto.randomUUID()
  }
  const connect = (limit = 100) =>
    designAPI(
      dir,
      'store',
      server.url.origin,
      () => keys.reader,
      () => keys.publisher,
      limit,
      () => keys.viewer
    )
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response(null, { status: 503 })
  })
  server.reload({ fetch: connect() })
  const url = 'http://127.0.0.1:' + server.port + '/api/v1/designs/'
  const get = (path, key = keys.reader, data = undefined, etag = undefined, slug = 'store') =>
    fetch(url + slug + '/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        ...(etag && { 'If-Match': etag })
      },
      body: data && JSON.stringify(data)
    })
  try {
    await writeFile(join(dir, '1.fig'), await exportFigFile(g))
    g.updateNode(frame.id, { width: 320 })
    await writeFile(join(dir, '2.fig'), await exportFigFile(g))
    await run({
      dir,
      get,
      keys,
      g,
      frame,
      restart: (limit) => server.reload({ fetch: connect(limit) })
    })
  } finally {
    await server.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
}
test('a contractor can page through visible layers without receiving hidden drafts, annotations or a source file', () =>
  fixture(async ({ dir, get, keys, g, frame }) => {
    const hidden = g.createNode('FRAME', frame.id, { name: 'Payroll', visible: false })
    g.createNode('TEXT', hidden.id, { text: 'Private contract' })
    g.createNode('TEXT', frame.id, { text: 'Approved' })
    await writeFile(join(dir, '3.fig'), await exportFigFile(g))
    const url = 'versions/3/'
    const read = async (key) => (await get(url + 'tree', key)).text()
    expect(await read(keys.reader)).toContain('Private contract')
    const publicTree = await read(keys.viewer)
    expect(publicTree).toContain('Approved')
    expect(publicTree).not.toContain('Private contract')
    expect(publicTree).not.toContain('Payroll')
    const page = await (await get(url + 'tree?after=3&limit=1', keys.viewer)).json()
    expect(page.items[0].text).toBe('Approved')
    for (const resource of ['handoff', 'variables', 'components', 'file'])
      expect((await get(url + resource, keys.viewer)).status).toBe(403)
    const old = keys.viewer
    keys.viewer = crypto.randomUUID()
    expect((await get(url + 'tree', old)).status).toBe(401)
    expect((await get(url + 'file', keys.reader)).status).toBe(200)
    keys.viewer = keys.reader
    expect((await get(url + 'file', keys.reader)).status).toBe(503)
  }))
test('a developer pages through a single approved design, compares handoffs and downloads the exact release', () =>
  fixture(async ({ dir, get, keys, restart }) => {
    const tree = 'versions/1/tree?limit=1'
    const first = await (await get(tree)).json()
    expect(first.items).toHaveLength(1)
    expect(first.next).toBeTruthy()
    const second = await (await get(tree + '&after=' + first.next)).json()
    expect(second.items[0]).toMatchObject({
      name: 'Basket',
      parentId: first.items[0].id,
      width: 240
    })
    expect((await get(tree, keys.reader, null, null, 'another')).status).toBe(404)
    expect((await get('versions/3/file')).status).toBe(404)
    for (const [v, width] of [
      [1, 240],
      [2, 320]
    ]) {
      const path = 'versions/' + v + '/'
      const copy = await get(path + 'file')
      expect(Buffer.from(await copy.arrayBuffer())).toEqual(await readFile(join(dir, v + '.fig')))
      const data = await (await get(path + 'handoff')).json()
      expect(data.items.find((row) => row.name === 'Basket')).toMatchObject({
        status: 'READY_FOR_DEV',
        baseline: { version: 'review' },
        measures: [{ kind: 'width', value: width }],
        notes: [{ text: 'Spacing' }]
      })
      expect(data.comments.map((c) => c.text)).toEqual(['Increase margin'])
    }
    const old = keys.reader
    keys.reader = crypto.randomUUID()
    expect((await get(tree, old)).status).toBe(401)
    restart(1)
    expect((await get(tree)).status).toBe(200)
    expect((await get(tree)).status).toBe(429)
    expect((await get(tree, keys.publisher)).status).toBe(200)
  }))
test('theme publisher creates light and dark modes, races another publisher, rejects cyclic aliases and reopens the winning file', () =>
  fixture(async ({ dir, get, keys, restart }) => {
    const { publisher, reader } = keys
    const create = {
      collection: 'Web',
      modes: ['Light', 'Dark'],
      variables: [
        { name: 'Base', type: 'FLOAT', values: [12, 20] },
        { name: 'Large', type: 'FLOAT', values: [16, 24] },
        { name: 'Gap', type: 'FLOAT', values: [{ alias: 'Base' }, { alias: 'Large' }] }
      ]
    }
    const token = (await get('versions/2/variables')).headers.get('etag')
    expect((await get('variables', reader, create, token)).status).toBe(403)
    expect((await get('variables', publisher, create)).status).toBe(428)
    const created = await get('variables', publisher, create, token)
    expect(created.status).toBe(201)
    const revision = created.headers.get('etag')
    const patch = (variable, target) => ({
      collection: 'Web',
      variable,
      mode: 'Light',
      value: { alias: target }
    })
    expect((await get('variables', publisher, patch('Base', 'Gap'), revision)).status).toBe(422)
    const update = () => get('variables', publisher, patch('Gap', 'Large'), revision)
    const writers = await Promise.all([update(), update()])
    expect(writers.map((r) => r.status).sort()).toEqual([201, 412])
    restart()
    expect((await readdir(dir)).sort()).toEqual(['1.fig', '2.fig', '3.fig', '4.fig'])
    for (const [id, alias] of [
      [3, 'Base'],
      [4, 'Large']
    ]) {
      const data = await (await get('versions/' + id + '/variables')).json()
      const graph = await parseFigFile(await (await get('versions/' + id + '/file')).arrayBuffer())
      const collection = [...graph.variableCollections.values()].find((c) => c.name === 'Web')
      expect(collection.modes.map((m) => m.name)).toEqual(['Light', 'Dark'])
      const byName = (name) => data.variables.find((r) => r.name === name)
      expect(byName('Gap').valuesByMode[collection.defaultModeId]).toEqual({
        aliasId: byName(alias).id
      })
      expect(graph.getChildren(graph.getPages()[0].id)[0].width).toBe(320)
    }
  }))
