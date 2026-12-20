import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { encode } from 'js-base64'

import { forms } from './forms.mjs'
test('preview discards orders, a release can be revoked, restored or disconnected, and records are never public', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orders-'))
  const db = join(dir, 'forms.sqlite')
  const token = crypto.randomUUID(),
    origin = 'http://127.0.0.1:18234'
  const config = {
    project: 'pilot',
    release: 'r1',
    mode: 'preview',
    enabled: true,
    acceptOrders: true
  }
  const plan = { title: 'Order', fields: ['SKU'], button: 'Submit' }
  const start = () => forms(db, () => ({ config, plan }), token, origin)
  let service = start()
  const call = (path = '/', key = token, body = undefined) =>
    service.fetch(
      new Request(origin + path, {
        method: body ? 'POST' : 'GET',
        body,
        headers: {
          authorization: 'Basic ' + encode('pilot:' + key),
          origin,
          'Content-Type': 'application/x-www-form-urlencoded'
        }
      })
    )
  const save = () => call('/orders/r1', token, 'f0=sku')
  try {
    expect(await (await save()).text()).toBe('Preview only')
    config.mode = 'published'
    expect((await save()).status).toBe(404)
    service.close()
    service = start()
    expect((await call('/', 'other-project')).status).toBe(401)
    expect(await (await call()).text()).not.toContain(token)
    expect(await (await save()).text()).toBe('Order accepted')
    expect((await call('/orders/r1')).status).toBe(404)
    config.acceptOrders = false
    expect((await save()).status).toBe(403)
    config.enabled = false
    expect((await call()).status).toBe(404)
    config.enabled = true
    config.release = 'r2'
    expect((await call()).status).toBe(200)
    expect((await save()).status).toBe(404)
    config.release = 'r1'
    expect((await call()).status).toBe(200)
    plan.title = 'Changed'
    expect((await call()).status).toBe(409)
    const check = new Database(db, { readonly: true })
    expect(check.query('SELECT scope FROM orders').all()).toEqual([{ scope: 'pilot/published/r1' }])
    check.close()
  } finally {
    service.close()
    await rm(dir, { recursive: true, force: true })
  }
})
test('a connector retry preserves the submission identifier and ignores other releases', async () => {
  const { flushOrder } = await import('./payload.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'orders-'))
  const db = join(dir, 'forms.sqlite'),
    token = crypto.randomUUID(),
    origin = 'http://127.0.0.1:18234'
  const config = {
    project: 'pilot',
    release: 'r1',
    mode: 'published',
    enabled: true,
    acceptOrders: true,
    payload: 'orders'
  }
  const form = forms(
    db,
    () => ({ config, plan: { title: 'Order', fields: ['Product'], button: 'Buy' } }),
    token,
    origin
  )
  const initialKey = crypto.randomUUID(),
    rotatedKey = crypto.randomUUID()
  const keyFile = join(dir, 'payload.key')
  await writeFile(keyFile, initialKey)
  const env = {
    MGLABS_PAYLOAD_ORIGIN: 'https://payload.invalid',
    MGLABS_PAYLOAD_KEY_FILE: keyFile,
    MGLABS_PAYLOAD_SCOPE: 'pilot/published/r1/orders',
    MGLABS_PAYLOAD_AUTH: 'users'
  }
  const calls = []
  const send = async (url, init) => {
    calls.push({ url, ...init })
    return new Response(null, { status: calls.length === 1 ? 503 : 201 })
  }
  try {
    const request = new Request(origin + '/orders/r1', {
      method: 'POST',
      body: new URLSearchParams({ f0: 'Sample' }),
      headers: { authorization: 'Basic ' + encode('pilot:' + token), origin }
    })
    expect((await form.fetch(request)).status).toBe(200)
    expect(await flushOrder(db, { ...config, enabled: false }, env, send)).toBe('disabled')
    await expect(flushOrder(db, { ...config, project: 'other' }, env, send)).rejects.toThrow()
    expect(await flushOrder(db, config, env, send)).toBe('pending')
    expect(calls[0].headers.Authorization).toBe('users API-Key ' + initialKey)
    await writeFile(keyFile, rotatedKey)
    await expect(
      flushOrder(db, config, { ...env, MGLABS_FORM_ENV: 'preview' }, send)
    ).rejects.toThrow()
    await expect(
      flushOrder(db, config, { ...env, MGLABS_PAYLOAD_KEY: initialKey }, send)
    ).rejects.toThrow()
    const competing = await Promise.all([
      flushOrder(db, config, env, send),
      flushOrder(db, config, env, send)
    ])
    expect(competing.sort()).toEqual(['busy', 'delivered'])
    expect(await flushOrder(db, config, env, send)).toBe('empty')
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe('https://payload.invalid/api/orders')
    expect(calls[1].headers.Authorization).toBe('users API-Key ' + rotatedKey)
    expect(calls[0].body).toBe(calls[1].body)
    expect(calls[0].body).not.toContain(initialKey)
    expect(calls[1].body).not.toContain(rotatedKey)
    expect(JSON.parse(calls[0].body).answers).toEqual(['Sample'])
  } finally {
    form.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('a shopper can retry a lost acknowledgement after restart without a second order or connector job', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'retry-order-'))
  const file = join(dir, 'forms.sqlite')
  const origin = 'http://127.0.0.1:18234'
  const token = crypto.randomUUID()
  const read = () => ({
    config: {
      project: 'market',
      mode: 'published',
      enabled: true,
      release: 'v1',
      acceptOrders: true,
      payload: 'orders'
    },
    plan: { title: 'Shop', fields: ['Item'], button: 'Buy' }
  })
  const headers = { authorization: 'Basic ' + encode('pilot:' + token), origin }
  let service = forms(file, read, token, origin)
  const open = async () => {
    const html = await (await service.fetch(new Request(origin + '/', { headers }))).text()
    const submission = html.match(/name="submission" value="([^"]+)"/)?.[1]
    expect(submission).toBeTruthy()
    return submission
  }
  const buy = (submission, f0 = 'mug') =>
    service.fetch(
      new Request(origin + '/orders/v1', {
        headers,
        method: 'POST',
        body: new URLSearchParams({ submission, f0 })
      })
    )
  try {
    const id = await open()
    expect((await buy(id)).status).toBe(200)
    service.close()
    service = forms(file, read, token, origin)
    expect((await buy(id)).status).toBe(200)
    expect((await buy(id, 'new item')).status).toBe(409)
    expect((await buy('invalid')).status).toBe(400)
    const check = new Database(file, { readonly: true })
    try {
      expect(check.query('SELECT data FROM orders').all()).toEqual([{ data: '["mug"]' }])
      expect(check.query('SELECT scope FROM payload_jobs').all()).toEqual([
        { scope: 'market/published/v1' }
      ])
      expect((await buy(await open())).status).toBe(200)
      expect(check.query('SELECT data FROM orders').all()).toHaveLength(2)
    } finally {
      check.close()
    }
  } finally {
    service.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('the buyer cannot confirm against a different form if fields are reordered during submission', async () => {
  const config = {
    project: 'shop',
    release: 'one',
    mode: 'published',
    enabled: true,
    acceptOrders: true
  }
  const token = crypto.randomUUID(),
    origin = 'https://shop.test'
  const plan = { title: 'Order', fields: ['Delivery address', 'Name'], button: 'Pay' }
  const service = forms(':memory:', () => ({ config, plan }), token, origin)
  try {
    const request = new Request(origin + '/orders/one', {
      method: 'POST',
      headers: { origin, authorization: 'Basic ' + encode('pilot:' + token) },
      body: new URLSearchParams({ f0: 'Paris', f1: 'Ada', submission: crypto.randomUUID() })
    })
    const pending = service.fetch(request)
    plan.fields.reverse()
    expect((await pending).status).toBe(409)
  } finally {
    service.close()
  }
})

test('a buyer reviews the exact order, only the confirmed version reaches the fulfilment queue and double-clicking is harmless', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'confirm-'))
  const path = join(dir, 'orders.sqlite')
  const origin = 'https://checkout.invalid',
    secret = crypto.randomUUID()
  const plan = {
    title: 'Book',
    button: 'Review',
    fields: ['Guest'],
    confirmation: {
      title: 'Check booking',
      button: 'Confirm booking',
      receipt: 'Booking confirmed'
    }
  }
  const config = {
    project: 'travel',
    mode: 'published',
    release: 'r1',
    enabled: true,
    acceptOrders: true,
    payload: 'rooms'
  }
  const app = forms(path, () => ({ plan, config }), secret, origin)
  const db = new Database(path)
  const submission = crypto.randomUUID()
  const send = (f0, confirmation) =>
    app.fetch(
      new Request(origin + '/orders/r1', {
        method: 'POST',
        headers: { origin, authorization: 'Basic ' + encode('pilot:' + secret) },
        body: new URLSearchParams({ submission, f0, ...(confirmation ? { confirmation } : {}) })
      })
    )
  const guest = 'Alice <Team> & "Friends"'
  try {
    const preview = await (await send(guest)).text()
    expect(preview).toContain('Check booking')
    expect(preview).toContain('Alice &lt;Team&gt; &amp; &quot;Friends&quot;')
    expect(preview).not.toContain('<Team>')
    const proof = preview.match(/name="confirmation" value="([^"]+)"/)?.[1]
    expect(proof).toBeTruthy()
    expect((await send('Other guest', proof)).status).toBe(409)
    config.payload = 'other'
    expect((await send(guest, proof)).status).toBe(409)
    config.payload = 'rooms'
    expect(db.query('SELECT * FROM orders').all()).toHaveLength(0)
    expect(db.query('SELECT * FROM payload_jobs').all()).toHaveLength(0)
    for (let i = 0; i < 2; i++)
      expect(await (await send(guest, proof)).text()).toBe('Booking confirmed')
    expect(db.query('SELECT * FROM orders').all()).toHaveLength(1)
    expect(db.query('SELECT * FROM payload_jobs').all()).toHaveLength(1)
  } finally {
    app.close()
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('rotating access revokes an already open checkout; an expired release cannot accept orders', async () => {
  let key = crypto.randomUUID()
  const origin = 'https://shop.invalid'
  const config = {
    project: 'store',
    mode: 'published',
    release: 'spring',
    enabled: true,
    acceptOrders: true,
    expiresAt: Date.now() + 60000
  }
  const plan = { title: 'Buy', button: 'Order', fields: ['Name'] }
  const service = forms(
    ':memory:',
    () => ({ config, plan }),
    () => key,
    origin
  )
  const open = (password) =>
    service.fetch(
      new Request(origin, { headers: { authorization: 'Basic ' + encode('pilot:' + password) } })
    )
  try {
    expect((await open(key)).status).toBe(200)
    const before = key
    key = crypto.randomUUID()
    expect((await open(before)).status).toBe(401)
    expect((await open(key)).status).toBe(200)
    const req = new Request(origin + '/orders/spring', {
      method: 'POST',
      headers: { origin, authorization: 'Basic ' + encode('pilot:' + key) },
      body: new URLSearchParams({ f0: 'Test' })
    })
    const reading = req.text.bind(req)
    req.text = () => {
      key = crypto.randomUUID()
      return reading()
    }
    expect((await service.fetch(req)).status).toBe(401)
    config.expiresAt = Date.now() - 1
    expect((await open(key)).status).toBe(404)
    key = ''
    expect((await open(key)).status).toBe(503)
  } finally {
    service.close()
  }
})

test('a merchant publishes the same order form for two brands without copying designs, mixing releases or exposing unpublished tokens', async () => {
  const { SceneGraph } = await import('@open-pencil/scene-graph')
  const { themes } = await import('./themes.mjs')
  const g = new SceneGraph()
  const set = g.createCollection('Brands')
  const light = set.defaultModeId
  g.renameMode(set.id, light, 'Paper')
  const dark = g.createMode(set.id, 'Night')
  const { BLACK: ink, WHITE: white } = await import('@open-pencil/scene-graph/constants')
  const make = (name, a, b) => {
    const variable = g.createVariable(name, 'COLOR', set.id, a)
    variable.valuesByMode[dark] = b
    return variable
  }
  const bg = make('background', white, ink)
  const fg = make('foreground', ink, white)
  const accent = make('accent', { aliasId: fg.id }, { aliasId: fg.id })
  const font = g.createVariable('font', 'STRING', set.id, 'Arial')
  font.valuesByMode[dark] = 'Inter'
  g.createVariable('secret', 'STRING', set.id, 'private').hiddenFromPublishing = true
  const { exportFigFile, parseFigFile } = await import('@open-pencil/core/io/formats/fig')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  await initCodec()
  const result = themes(await parseFigFile((await exportFigFile(g)).slice().buffer), 'Brands')
  expect(result).toEqual(themes(g, 'Brands'))
  expect(result.Night.font).toBe('Inter')
  expect(result.Paper.accent).toBe('#000000')
  expect(JSON.stringify(result)).not.toContain('private')
  fg.hiddenFromPublishing = true
  expect(() => themes(g, 'Brands')).toThrow()
  fg.hiddenFromPublishing = false
  accent.valuesByMode[dark] = { aliasId: bg.id }
  expect(() => themes(g, 'Brands')).toThrow()
  const dir = await mkdtemp(join(tmpdir(), 'brand-form-'))
  const config = {
    project: 'mobile',
    release: 'one',
    enabled: true,
    mode: 'published',
    acceptOrders: true,
    theme: result.Paper
  }
  const plan = { title: 'Order', fields: ['SKU'], button: 'Buy' }
  const origin = 'https://orders.invalid',
    token = crypto.randomUUID()
  const service = forms(join(dir, 'shop.sqlite'), () => ({ config, plan }), token, origin)
  const open = () =>
    service.fetch(
      new Request(origin, { headers: { authorization: 'Basic ' + encode('pilot:' + token) } })
    )
  try {
    const first = await open()
    expect(first.headers.get('Content-Security-Policy')).toContain("style-src 'sha256-")
    expect(await first.text()).toContain('background:#ffffff')
    const pending = service.fetch(
      new Request(origin + '/orders/one', {
        method: 'POST',
        headers: { origin, authorization: 'Basic ' + encode('pilot:' + token) },
        body: new URLSearchParams({ f0: 'Test item' })
      })
    )
    config.theme = result.Night
    expect((await pending).status).toBe(409)
    expect((await open()).status).toBe(409)
    config.release = 'two'
    const next = await open()
    expect(await next.text()).toContain('background:#000000')
    config.release = 'one'
    config.theme = result.Paper
    expect((await open()).status).toBe(200)
  } finally {
    service.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('the rehearsal link cannot expose live orders, even after rotating or swapping the mounted files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'profiles-'))
  const origin = 'https://orders.example'
  const rehearsal = crypto.randomUUID(),
    live = crypto.randomUUID(),
    next = crypto.randomUUID()
  const preview = join(root, 'preview'),
    release = join(root, 'release')
  const plan = { title: 'Checkout', fields: ['Item'], button: 'Buy' }
  const services = []
  const start = (mode, env) => {
    const service = forms(
      join(root, mode + '.db'),
      () => ({
        plan,
        config: { project: 'pilot', mode, release: 'r1', enabled: true, acceptOrders: true }
      }),
      { env },
      origin
    )
    services.push(service)
    return service
  }
  const request = (server, key) =>
    server.fetch(
      new Request(origin + '/', { headers: { authorization: 'Basic ' + encode('pilot:' + key) } })
    )
  const prod = { MGLABS_FORM_ENV: 'published', MGLABS_PUBLISHED_FORM_TOKEN_FILE: release }
  const demo = { MGLABS_FORM_ENV: 'preview', MGLABS_PREVIEW_FORM_TOKEN_FILE: preview }
  try {
    await writeFile(preview, 'preview:' + rehearsal)
    await writeFile(release, 'published:' + live)
    expect(() => start('published', demo)).toThrow()
    expect(() => start('preview', { ...demo, MGLABS_FORM_TOKEN: live })).toThrow()
    expect(() => start('published', { ...prod, MGLABS_PREVIEW_FORM_TOKEN_FILE: preview })).toThrow()
    const staging = start('preview', demo),
      shop = start('published', prod)
    expect((await request(staging, rehearsal)).status).toBe(200)
    expect((await request(staging, live)).status).toBe(401)
    expect((await request(shop, rehearsal)).status).toBe(401)
    expect((await request(shop, live)).status).toBe(200)
    await writeFile(release, 'published:' + next)
    expect((await request(shop, live)).status).toBe(401)
    const response = await request(shop, next)
    expect(response.status).toBe(200)
    const page = await response.text()
    expect(page).toContain('Checkout')
    for (const key of [next, live, rehearsal]) expect(page).not.toContain(key)
    await writeFile(release, 'preview:' + rehearsal)
    const error = await request(shop, rehearsal)
    expect(error.status).toBe(503)
    expect(await error.text()).toBe('Unavailable')
    expect((await request(staging, rehearsal)).status).toBe(200)
  } finally {
    for (const service of services) service.close()
    await rm(root, { force: true, recursive: true })
  }
})

test('a visitor corrects the consultation date and cannot submit an impossible day or reuse the old confirmation', async () => {
  const token = crypto.randomUUID(),
    origin = 'https://booking.example'
  const submission = crypto.randomUUID()
  const plan = {
    title: 'Consultation',
    fields: ['Visitor', 'Date'],
    button: 'Next',
    dateField: 'Date',
    confirmation: { title: 'Review', button: 'Confirm', receipt: 'Booked' }
  }
  const config = {
    project: 'office',
    release: 'r1',
    mode: 'published',
    enabled: true,
    acceptOrders: true
  }
  const app = forms(':memory:', () => ({ plan, config }), token, origin)
  const headers = { origin, authorization: 'Basic ' + encode('pilot:' + token) }
  const send = (f1, confirmation) =>
    app.fetch(
      new Request(origin + '/orders/r1', {
        method: 'POST',
        headers,
        body: new URLSearchParams({
          submission,
          f0: 'Ada',
          f1,
          ...(confirmation ? { confirmation } : {})
        })
      })
    )
  const proof = async (date) =>
    (await (await send(date)).text()).match(/name="confirmation" value="([^"]+)"/)?.[1]
  try {
    expect(await (await app.fetch(new Request(origin, { headers }))).text()).toContain(
      'type="date"'
    )
    for (const bad of ['2027-02-29', '2028-04-31', '2028-02-29T01:00:00Z', '0000-01-01', ''])
      expect((await send(bad)).status).toBe(400)
    const initial = await proof('2028-02-29')
    expect(initial).toBeTruthy()
    expect((await send('2028-03-01', initial)).status).toBe(409)
    const corrected = await proof('2028-03-01')
    expect(corrected).toBeTruthy()
    expect(await (await send('2028-03-01', corrected)).text()).toBe('Booked')
  } finally {
    app.close()
  }
})

test('a no-referrer booking is accepted only from the issuing browser on its own site and release', async () => {
  const origin = 'https://forms.example.org'
  const secret = crypto.randomUUID()
  const authorization = 'Basic ' + encode('pilot:' + secret)
  const config = {
    project: 'course',
    release: 'july',
    mode: 'published',
    enabled: true,
    acceptOrders: true
  }
  const service = forms(
    ':memory:',
    () => ({ config, plan: { title: 'Course', fields: ['Name'], button: 'Join' } }),
    secret,
    origin
  )
  try {
    const res = await service.fetch(
      new Request(origin, { headers: { authorization, 'sec-fetch-mode': 'navigate' } })
    )
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    const html = await res.text()
    const cookie = res.headers.get('set-cookie')
    expect(cookie).toContain('HttpOnly; SameSite=Strict; Secure')
    const body = new URLSearchParams({ f0: 'Ada' })
    for (const key of ['submission', 'browserProof']) {
      const value = html.match(new RegExp('name="' + key + '" value="([^"]+)"'))?.[1]
      expect(value).toBeTruthy()
      body.set(key, value)
    }
    const send = async (changes = {}, payload = body) =>
      (
        await service.fetch(
          new Request(origin + '/orders/' + config.release, {
            method: 'POST',
            body: payload,
            headers: {
              authorization,
              origin: 'null',
              cookie: cookie.split(';')[0],
              'sec-fetch-site': 'same-origin',
              'sec-fetch-mode': 'navigate',
              ...changes
            }
          })
        )
      ).status
    expect(await send({ cookie: '' })).toBe(403)
    expect(await send({ origin: 'https://outside.example.org' })).toBe(403)
    expect(await send({ 'sec-fetch-site': 'cross-site' })).toBe(403)
    expect(await send({ 'sec-fetch-site': 'same-site' })).toBe(403)
    expect(await send({}, new URLSearchParams({ f0: 'Ada' }))).toBe(403)
    const wrong = new URLSearchParams(body)
    wrong.set('submission', crypto.randomUUID())
    expect(await send({}, wrong)).toBe(403)
    expect(await send()).toBe(200)
    expect(await send()).toBe(200)
    config.release = 'august'
    expect(await send()).toBe(403)
  } finally {
    service.close()
  }
})
