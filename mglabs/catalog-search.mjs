import assert from 'node:assert/strict'

import { chromium, webkit } from '@playwright/test'
import { zipSync } from 'fflate'
import { toUint8Array } from 'js-base64'

import { createEditor } from '@open-pencil/core'

import { buildSite } from '../src/app/editor/handoff/site.ts'
import { sites } from './site.mjs'

const { graph, state } = createEditor()
for (const slug of ['index', 'tea', 'coffee', 'draft']) {
  graph.createNode('FRAME', state.currentPageId, {
    name: '@site/' + slug + '/desktop',
    width: 320,
    height: 190
  })
}
const files = await buildSite(
  graph,
  state.currentPageId,
  new Map([
    ['index', 'Каталог'],
    ['tea', 'Чай'],
    ['coffee', 'Кофе']
  ]),
  async () =>
    toUint8Array(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    ),
  new Map([
    ['coffee', 'Зёрна'],
    ['draft', 'Секрет']
  ]),
  true
)
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  const app = sites(':memory:', 'catalog.invalid')
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', async (route) => {
      const url = route.request().url()
      assert.equal(new URL(url).host, 'catalog.invalid')
      const res = app.fetch(new Request(url))
      await route.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: Buffer.from(await res.arrayBuffer())
      })
    })
    const id = await app.publish(zipSync(files, { level: 0 }))
    const url = 'https://catalog.invalid/v/' + id + '/index.html'
    await page.goto(url)
    const search = page.getByRole('searchbox')
    assert.equal(await page.getByText('Секрет').count(), 0)
    await search.fill('  ЗЁРНА ')
    assert.equal(await page.locator('article:visible').count(), 1)
    assert.equal(await page.locator('#matches').textContent(), '1')
    await search.fill('сок')
    assert.equal(await page.locator('article:visible').count(), 0)
    await search.fill('чай')
    const choice = page.locator('article:visible a')
    assert.equal(await choice.innerText(), 'Чай')
    await choice.press('Enter')
    await page.waitForURL('**/tea.html', { timeout: 5000 })
    assert.deepEqual(errors, [])
    app.revoke()
    assert.equal((await page.reload()).status(), 404)
    assert.equal((await page.goto(url)).status(), 404)
    process.stdout.write(engine.name() + ' passed search, keyboard and revocation\n')
  } finally {
    app.close()
    await browser.close()
  }
}
