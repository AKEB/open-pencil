import { test, expect } from 'bun:test'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

import { variablesAPI } from './variables-api.mjs'

test('the build reads only published theme modes, uses a conditional request and loses access on key rotation', async () => {
  await initCodec()
  const g = new SceneGraph()
  const draft = g.createCollection('Internal')
  g.createVariable('Draft', 'STRING', draft.id, 'private')
  const publicSet = g.createCollection('Web')
  const light = publicSet.defaultModeId
  g.renameMode(publicSet.id, light, 'Light')
  const dark = g.createMode(publicSet.id, 'Dark')
  const base = g.createVariable('Gap', 'FLOAT', publicSet.id, 12)
  base.valuesByMode[dark] = 16
  base.description = 'private'
  const accent = g.createVariable('Toolbar gap', 'FLOAT', publicSet.id, { aliasId: base.id })
  accent.valuesByMode[dark] = { aliasId: base.id }
  const hidden = g.createVariable('Secret', 'STRING', publicSet.id, 'private')
  hidden.hiddenFromPublishing = true
  const copy = await parseFigFile((await exportFigFile(g)).slice().buffer)
  let key = crypto.randomUUID()
  const origin = 'https://design.invalid'
  const service = variablesAPI(copy, ['Web'], origin, () => key)
  const read = (path, token = key, etag = '') =>
    service.fetch(
      new Request(origin + path, {
        headers: { authorization: 'Bearer ' + token, 'if-none-match': etag }
      })
    )
  const path = '/api/v1/variables'
  expect((await read(path, 'wrong')).status).toBe(401)
  const response = await read(path)
  const etag = response.headers.get('etag')
  expect(etag).toBeTruthy()
  const value = await response.json()
  expect(value.collections.map((c) => c.name)).toEqual(['Web'])
  expect(value.variables.map((v) => v.name)).toEqual(['Gap', 'Toolbar gap'])
  expect(JSON.stringify(value)).not.toContain('private')
  const item = await (await read(path + '/' + encodeURIComponent(accent.id))).json()
  expect(item.valuesByMode[light]).toEqual({ aliasId: base.id })
  expect(value.variables[0].valuesByMode[dark]).toBe(16)
  expect((await read(path + '/' + encodeURIComponent(hidden.id))).status).toBe(404)
  expect((await read(path, key, etag)).status).toBe(304)
  const old = key
  key = crypto.randomUUID()
  expect((await read(path, old, etag)).status).toBe(401)
  expect((await read(path)).status).toBe(200)
})
test('an alias cannot publish a private dependency and cyclic tokens fail before starting', () => {
  const g = new SceneGraph()
  const a = g.createCollection('Web'),
    b = g.createCollection('Internal')
  const primitive = g.createVariable('Cost', 'FLOAT', b.id, 22)
  const alias = g.createVariable('Reference', 'FLOAT', a.id, { aliasId: primitive.id })
  const serve = () => variablesAPI(g, ['Web'], 'https://example.invalid', () => crypto.randomUUID())
  expect(serve).toThrow()
  alias.valuesByMode[a.defaultModeId] = { aliasId: alias.id }
  expect(serve).toThrow()
})
