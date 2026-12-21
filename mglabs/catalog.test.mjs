import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { encode } from 'js-base64'

import { forms } from './forms.mjs'
import { lifetimeGate } from './link-policy.mjs'
test('mobile shop filters, keeps repeated items, refuses forged merchandise, rotates access and rolls back the published catalog', async () => {
  const config = {
    project: 'alpha',
    release: 'r1',
    mode: 'published',
    enabled: true,
    acceptOrders: true,
    expiresAt: Date.now() + 60000
  }
  const plan = {
    title: 'Shop',
    fields: ['Items'],
    button: 'Buy',
    products: ['Coffee', 'Tea & mint']
  }
  const origin = 'https://shop.example'
  let secret = crypto.randomUUID()
  const original = secret
  const service = forms(
    ':memory:',
    () => ({ config, plan }),
    () => secret,
    origin
  )
  const request = (path, key = secret, body = undefined) =>
    service.fetch(
      new Request(origin + path, {
        headers: {
          authorization: 'Basic ' + encode('pilot:' + key),
          origin,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        method: body ? 'POST' : 'GET',
        body
      })
    )
  try {
    const result = await (await request('/?q=tea')).text()
    expect(result).toContain('Add Tea &amp; mint')
    expect(result).not.toContain('Coffee')
    const checkout = '/shop/r1/checkout?item=1&item=1'
    expect(await (await request(checkout)).text()).toContain('Tea &amp; mint | Tea &amp; mint')
    expect((await request('/shop/r1/cart?item=90')).status).toBe(404)
    expect((await request('/orders/r1', secret, 'f0=Fake')).status).toBe(400)
    expect((await request('/orders/r1', secret, 'f0=Coffee')).status).toBe(200)
    secret = crypto.randomUUID()
    for (const route of ['/', '/shop/r1', '/shop/r1/cart', checkout])
      expect((await request(route, original)).status).toBe(401)
    config.release = 'r2'
    expect((await request(checkout)).status).toBe(404)
    config.release = 'r1'
    expect((await request(checkout)).status).toBe(200)
    config.expiresAt = 1
    expect((await request(checkout)).status).toBe(404)
  } finally {
    service.close()
  }
})

test('a restored publication cannot reset its lifetime, a changed policy affects existing routes and a broken mount closes them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'policy-')),
    path = join(dir, 'public.toml')
  const db = new Database(':memory:')
  let time = 100
  const set = (days) =>
    writeFile(
      path,
      '[deployment]\nshare_lifetime_days=' +
        days +
        '\n[entitlements.sharing]\nlinks=true\nguest_view=true\nrequire_password=true'
    )
  try {
    const check = lifetimeGate(db, path, () => time)
    await set(2)
    expect(check('shop', true)).toBe(true)
    time += 86400000
    expect(check('shop')).toBe(true)
    await set(1)
    expect(check('shop', true)).toBe(false)
    expect(check('next', true)).toBe(true)
    expect(check('old-unvisited', true, 100)).toBe(false)
    await writeFile(path, '[broken')
    expect(check('next')).toBe(false)
  } finally {
    db.close()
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
  const proxy =
    process.env.MGLABS_APACHE_DRILL === '1' ? await rehearsalProxy(origin, services) : undefined
  const request = (server, key) => {
    const headers = { authorization: 'Basic ' + encode('pilot:' + key) }
    if (proxy)
      return fetch(proxy.url + '/' + services.indexOf(server) + '?token=secret-canary', { headers })
    return server.fetch(new Request(origin + '/', { headers }))
  }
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
    if (proxy) {
      const { access, error: errors } = await proxy.logs()
      for (const code of [200, 401, 503]) expect(access).toContain('GET ' + code)
      for (const key of ['secret-canary', live, rehearsal, next]) {
        expect(access + errors).not.toContain(key)
        expect(access + errors).not.toContain(encode('pilot:' + key))
      }
    }
  } finally {
    await proxy?.close()
    for (const service of services) service.close()
    await rm(root, { force: true, recursive: true })
  }
})

// Exercise both deployments behind one private reverse proxy with independent credential files.
async function rehearsalProxy(origin, services) {
  const { proxyThroughApache } = await import('@open-pencil/test-support/reverse-proxy')
  return proxyThroughApache((request) => {
    const path = new URL(request.url).pathname
    const service = path === '/0' || path === '/1' ? services[Number(path.slice(1))] : null
    if (!service) return new Response(null, { status: 404 })
    return service.fetch(new Request(origin + '/', { headers: request.headers }))
  })
}

test('the same one-day policy denies an undated release and all routes of a day-old shop even if nobody visited it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'first-visit-'))
  const path = join(dir, 'policy.toml')
  const secret = crypto.randomUUID()
  const config = {
    project: 'store',
    mode: 'published',
    release: 'first',
    enabled: true,
    acceptOrders: true
  }
  const plan = { title: 'Shop', products: ['Tea'], fields: ['Items'], button: 'Buy' }
  const origin = 'https://shop.example'
  const service = forms(
    ':memory:',
    () => ({ config, plan }),
    { env: { MGLABS_FORM_TOKEN: secret, MGLABS_LINK_POLICY_TOML: path } },
    origin
  )
  const get = (path) =>
    service.fetch(
      new Request(origin + path, {
        headers: { authorization: 'Basic ' + encode('pilot:' + secret) }
      })
    )
  try {
    await writeFile(
      path,
      '[deployment]\nshare_lifetime_days=1\n[entitlements.sharing]\nlinks=true\nguest_view=true\nrequire_password=true'
    )
    expect((await get('/')).status).toBe(404)
    config.publishedAt = Date.now() - 86400000
    for (const route of ['/', '/shop/first/cart?item=0', '/shop/first/checkout?item=0'])
      expect((await get(route)).status).toBe(404)
    config.publishedAt = Date.now()
    expect((await get('/')).status).toBe(404)
    config.release = 'next'
    expect((await get('/')).status).toBe(200)
  } finally {
    service.close()
    await rm(dir, { recursive: true, force: true })
  }
})
