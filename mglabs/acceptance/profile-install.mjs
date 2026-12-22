// Exercise an isolated Cloud web build. No real login, customer data or outbound traffic.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { chromium, webkit } from '@playwright/test'

import { repoPath } from '@open-pencil/test-support/paths'

import { checkInstallation } from './installation.mjs'

async function inventory(dir) {
  const files = new Map()
  async function visit(folder) {
    for (const child of await readdir(join(dir, folder), { withFileTypes: true })) {
      const key = folder + child.name
      if (child.isDirectory()) await visit(key + '/')
      else {
        assert.ok(child.isFile(), 'Only regular assets may be deployed')
        const hash = createHash('sha256')
        for await (const chunk of createReadStream(join(dir, key))) hash.update(chunk)
        files.set(key, hash.digest('hex'))
      }
    }
  }
  await visit('')
  for (const name of [
    'mglabs-profile.json',
    'index.html',
    'cloud.html',
    'THIRD-PARTY-NOTICES.md',
    'sw.js'
  ])
    assert.ok(files.has(name), 'Missing ' + name)
  return Object.fromEntries([...files].sort(([x], [y]) => (x < y ? -1 : 1)))
}

async function smoke(engine, dir, hashes, app) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  const origin = 'https://pilot-install.test'
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block' })
    const external = new Set()
    const missing = []
    await ctx.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) {
        external.add(url.hostname)
        return route.abort()
      }
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/')) {
        const response = await app.request(url.pathname + url.search)
        if (response.status !== 200 && response.status !== 401)
          missing.push(url.pathname + ' ' + response.status)
        return route.fulfill({
          status: response.status,
          body: await response.text(),
          contentType: response.headers.get('content-type') ?? 'application/json'
        })
      }
      const asset = decodeURIComponent(url.pathname.slice(1))
      const path = asset === 'welcome' ? 'cloud.html' : asset || 'index.html'
      if (!Object.hasOwn(hashes, path)) {
        if (['script', 'stylesheet', 'font'].includes(route.request().resourceType()))
          missing.push(path)
        return route.fulfill({ status: 404, body: '' })
      }
      return route.fulfill({ path: join(dir, path) })
    })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 100)))
    page.on('console', (e) => {
      if (e.type() === 'error' && !e.text().includes('401')) errors.push(e.text().slice(0, 120))
    })
    const response = await page.goto(origin + '/')
    assert.equal(response.status(), 200)
    await page.waitForURL(origin + '/welcome**')
    await page
      .locator('button:visible,canvas:visible,a[href]:visible,input:visible')
      .first()
      .waitFor({ timeout: 30000 })
    process.stdout.write(
      JSON.stringify({ url: page.url(), external: [...external], missing, errors }) + '\n'
    )
    const features = await page.evaluate(
      async () => (await (await fetch('/mglabs-profile.json')).json()).features
    )
    assert.deepEqual(features, profile.features)
    assert.deepEqual(missing, [])
    assert.deepEqual(errors, [])
    assert.deepEqual([...external], [])
    process.stdout.write(
      JSON.stringify({ browser: engine.name(), external: [...external], missing, errors }) + '\n'
    )
  } finally {
    await browser.close()
  }
}
const [dir, file, mode, kind = 'studio'] = process.argv.slice(2)
if (!dir || !file || !['record', 'verify', 'inventory'].includes(mode))
  throw new Error('Expected build directory, external receipt file, record or verify')
const assets = await inventory(dir)
const profile = JSON.parse(await readFile(join(dir, 'mglabs-profile.json'), 'utf8'))
const services = checkInstallation(
  profile,
  kind,
  (await import(repoPath('package.json'), { with: { type: 'json' } })).default.version
)
const receipt = { profile, assets }
if (mode !== 'record')
  assert.ok(
    isDeepStrictEqual(receipt, JSON.parse(await readFile(file, 'utf8'))),
    'Build differs from reviewed installation'
  )
if (mode !== 'inventory') {
  const { testApp } = await import(
    repoPath('packages/cloud/tests/integration/server/documents/publication-context.ts')
  )
  const session = await testApp()
  session.setActor(null)
  try {
    for (const engine of [chromium, webkit]) await smoke(engine, dir, assets, session.app)
  } finally {
    await session.runtime.close()
  }
}
assert.deepEqual(await inventory(dir), assets)
if (mode === 'record')
  await writeFile(file, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
process.stdout.write(
  JSON.stringify({
    browserChecked: mode !== 'inventory',
    count: Object.keys(assets).length,
    services,
    receipt: createHash('sha256')
      .update(await readFile(file))
      .digest('hex'),
    profile
  }) + '\n'
)
