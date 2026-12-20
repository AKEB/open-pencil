import assert from 'node:assert/strict'

import { chromium, webkit } from '@playwright/test'

import { mediaPolicy } from '../vite/media-policy.ts'

const allowed = 'https://assets.example.test'
assert.equal(mediaPolicy(undefined), '')
assert.ok(!mediaPolicy('').includes(allowed))
for (const bad of [
  '*',
  'http://cdn.example',
  'https://*.example',
  'https://cdn.example/path',
  'https://a.example@b.example',
  allowed + ';',
  allowed + ','
])
  assert.throws(() => mediaPolicy(bad))
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  const seen = []
  const forbidden = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      seen.push(new URL(req.url).pathname)
      return new Response('Not allowed')
    }
  })
  const origin = 'http://127.0.0.1:' + forbidden.port
  const local = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname
      if (path.startsWith('/redirect')) return Response.redirect(origin + path, 302)
      return new Response(
        `<html><head><meta http-equiv="Content-Security-Policy" content="${mediaPolicy(allowed)}"></head><body>
    <img id="ok" src="${allowed}/logo.svg"><iframe src="${allowed}/preview"></iframe>
    <img src="${origin}/image"><iframe src="${origin}/page"></iframe>
    <img src="/redirect-image"><iframe src="/redirect-page"></iframe></body></html>`,
        { headers: { 'Content-Type': 'text/html' } }
      )
    }
  })
  try {
    const page = await browser.newPage()
    await page.route(allowed + '/**', (route) =>
      route.request().url().endsWith('svg')
        ? route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="20"/>'
          })
        : route.fulfill({ contentType: 'text/html', body: '<p>Preview</p>' })
    )
    await page.goto('http://127.0.0.1:' + local.port)
    assert.equal(await page.locator('#ok').evaluate((n) => n.naturalWidth), 11)
    assert.equal(
      await page.frameLocator('iframe').first().locator('p').innerText({ timeout: 4000 }),
      'Preview'
    )
    assert.deepEqual(seen, [])
    console.warn(
      engine.name(),
      'allowed an image and embed, no requests to blocked host directly or via redirect'
    )
  } finally {
    await browser.close()
    local.stop(true)
    forbidden.stop(true)
  }
}
