import { test, expect } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { zipSync, strToU8 } from 'fflate'
import { encode, toUint8Array } from 'js-base64'

import { createEditor } from '@open-pencil/core'

import { catalogScript, catalogPolicy, buildSite } from '../src/app/editor/handoff/site.ts'
import { sites } from './site.mjs'
test('a catalog republishes trusted search code, escapes product data and excludes unapproved cards', async () => {
  const { graph, state } = createEditor()
  const page = state.currentPageId
  for (const slug of ['index', 'tea', 'coffee', 'private'])
    graph.createNode('FRAME', page, { name: '@site/' + slug + '/desktop', width: 320, height: 190 })
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  const files = await buildSite(
    graph,
    page,
    new Map([
      ['index', 'Каталог'],
      ['tea', 'Чай'],
      ['coffee', 'Кофе']
    ]),
    async () => png,
    new Map([
      ['tea', '<b>500</b>'],
      ['private', 'secret']
    ]),
    true
  )
  const app = sites(':memory:', 'catalog.invalid')
  try {
    const input = new TextDecoder().decode(files['index.html'])
    files['index.html'] = strToU8(input.replace(catalogScript, 'alert(1)'))
    const id = await app.publish(zipSync(files, { level: 0 }))
    const res = app.fetch(new Request('https://catalog.invalid/v/' + id + '/index.html'))
    const content = await res.text()
    expect(content).toContain(catalogScript)
    expect(content).not.toContain('alert(1)')
    expect(content).toContain('&lt;b&gt;500&lt;/b&gt;')
    expect(content).not.toContain('secret')
    expect(content.match(/<article>/g)).toHaveLength(2)
    expect(res.headers.get('Content-Security-Policy')).toContain(catalogPolicy)
    expect(catalogPolicy).toContain(createHash('sha256').update(catalogScript).digest('base64'))
  } finally {
    app.close()
  }
})
test('a publisher rolls back, a hidden release goes away and stale HTML cannot run', async () => {
  const app = sites(':memory:', 'site.invalid')
  const { graph } = createEditor(),
    page = graph.getPages()[0].id
  for (const name of ['index/desktop', 'index/mobile', 'shop/desktop'])
    graph.createNode('FRAME', page, { name: '@site/' + name, width: 320, height: 200 })
  const png = Buffer.from(
    toUint8Array(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    )
  )
  const data = await buildSite(
    graph,
    page,
    new Map([
      ['index', 'Home'],
      ['shop', 'Shop']
    ]),
    async () => png,
    new Map([
      ['index', 'Купить билет <сегодня> & завтра'],
      ['draft', 'secret']
    ])
  )
  const zip = () => zipSync(data, { level: 0 })
  const get = (path) => app.fetch(new Request('https://site.invalid' + path))
  try {
    const first = await app.publish(zip())
    const path = get('/').headers.get('Location')
    expect(path).toBe('/v/' + first + '/index.html')
    expect(await get(path).text()).toContain('index-mobile.png')
    const home = await get(path).text()
    expect(home).toContain('<h1>Home</h1>')
    expect(home).toContain('aria-current="page"')
    expect(home).toContain('Купить билет &lt;сегодня&gt; &amp; завтра')
    expect(home).not.toContain('secret')
    expect(get(path.replace('index', 'shop')).status).toBe(200)
    data['shop.html'] = strToU8('<title>New</title><script>void 0</script>')
    const second = await app.publish(zip())
    expect(get(path).status).toBe(404)
    const html = await get('/v/' + second + '/shop.html').text()
    expect(html).toContain('New')
    expect(html).not.toContain('<script>')
    app.activate(first)
    expect(get('/').headers.get('Location')).toBe(path)
    data['draft.txt'] = strToU8('private')
    await expect(app.publish(zip())).rejects.toThrow()
    expect(get(path).status).toBe(200)
    app.revoke()
    expect(get(path).status).toBe(404)
  } finally {
    app.close()
  }
})
test('a private campaign protects direct images, survives a rollback, rotates the password and expires across restarts', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'campaign-')),
    path = join(folder, 'web.sqlite')
  const host = 'launch.invalid'
  let time = 1000
  const policy = join(folder, 'policy.toml')
  const configure = (links, required) =>
    writeFile(
      policy,
      '[entitlements.sharing]\nlinks = ' +
        links +
        '\nguest_view = true\nrequire_password = ' +
        required
    )
  await configure(true, false)
  let app = sites(path, host, () => time, policy)
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  const publish = (title) =>
    app.publish(
      zipSync(
        { 'index.html': strToU8('<title>' + title + '</title>'), 'index-desktop.png': png },
        { level: 0, mtime: new Date('2025-01-01') }
      )
    )
  const request = (url, token, method = 'GET') =>
    app.fetch(
      new Request('https://' + host + url, {
        method,
        headers: token ? { authorization: 'Basic ' + encode('pilot:' + token) } : {}
      })
    )
  const token = crypto.randomUUID(),
    replacement = crypto.randomUUID()
  try {
    const previous = await publish('Before')
    expect((await request('/')).status).toBe(302)
    await configure(true, true)
    expect((await request('/v/' + previous + '/index.html')).status).toBe(404)
    expect(() => app.activate(previous)).toThrow()
    await expect(publish('Bypass')).rejects.toThrow()
    await app.protect(token, 1)
    const first = await publish('Campaign')
    const direct = '/v/' + first + '/index-desktop.png'
    expect((await request('/')).status).toBe(401)
    expect((await request(direct, undefined, 'HEAD')).status).toBe(401)
    expect((await request(direct, 'wrong')).status).toBe(401)
    expect((await request(direct, token)).status).toBe(200)
    await publish('Updated')
    app.activate(first)
    app.close()
    app = sites(path, host, () => time, policy)
    expect((await request(direct)).status).toBe(401)
    await app.protect(replacement, 1)
    expect((await request(direct, token)).status).toBe(401)
    expect((await request(direct, replacement)).status).toBe(200)
    await configure(false, true)
    expect((await request(direct, replacement)).status).toBe(404)
    await writeFile(policy, '[invalid')
    expect((await request(direct, replacement)).status).toBe(404)
    await configure(true, true)
    time += 3600000
    expect((await request(direct, replacement)).status).toBe(404)
    expect(() => app.activate(first)).toThrow()
    expect((await request('/', replacement)).status).toBe(404)
    await writeFile(
      policy,
      '[deployment]\nshare_lifetime_days=1\n[entitlements.sharing]\nlinks=true\nguest_view=true\nrequire_password=false'
    )
    await app.protect(replacement, 48)
    expect((await request(direct, replacement)).status).toBe(200)
    time += 23 * 3600000
    expect((await request(direct, replacement)).status).toBe(404)
    expect((await request('/', replacement)).status).toBe(404)
    expect(() => app.activate(first)).toThrow()
    await expect(publish('Campaign')).rejects.toThrow()
    await publish('Next campaign')
    expect((await request('/', replacement)).status).toBe(302)
  } finally {
    app.close()
    await rm(folder, { recursive: true, force: true })
  }
})
