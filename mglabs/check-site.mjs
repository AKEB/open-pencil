import assert from 'node:assert/strict'

import { chromium, webkit } from '@playwright/test'
import { zipSync, strToU8 } from 'fflate'
import { toUint8Array } from 'js-base64'

import { sites } from './site.mjs'

const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => app.fetch(req) })
const app = sites(':memory:', server.url.host)
const png = Buffer.from(
  toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
)
const zip = (title) =>
  zipSync(
    {
      'index.html': strToU8('<title>' + title + '</title>'),
      'shop.html': strToU8('<title>Shop</title>'),
      'index-mobile.png': png,
      'index-desktop.png': png,
      'shop-desktop.png': png
    },
    { level: 0 }
  )
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
    try {
      const first = await app.publish(zip('Home'))
      for (const width of [390, 1440]) {
        const page = await browser.newPage({ viewport: { width, height: 844 } })
        page.setDefaultTimeout(6000)
        await page.goto(server.url.href)
        assert.equal(await page.title(), 'Home')
        const source = await page.locator('img').evaluate(async (n) => {
          await n.decode()
          return n.currentSrc
        })
        assert.ok(source.endsWith(width === 390 ? 'index-mobile.png' : 'index-desktop.png'))
        await page.getByRole('link', { name: 'Shop' }).click()
        await page.waitForURL('**/shop.html')
        assert.equal(await page.title(), 'Shop')
        await app.publish(zip('New'))
        assert.equal((await page.reload()).status(), 404)
        app.activate(first)
        await page.goto(server.url.href)
        assert.equal(await page.title(), 'Home')
        await page.close()
        process.stdout.write([engine.name(), width, 'ok'].join(' ') + '\n')
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  server.stop(true)
  app.close()
}
