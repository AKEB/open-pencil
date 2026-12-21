import assert from 'node:assert/strict'

import { actor, testApp } from '#cloud-tests/integration/server/documents/publication-context'
import { chromium, webkit } from '@playwright/test'

// The fixture provides a single session resolver. Serialize identity changes, not browser actions.
for (const engine of [chromium, webkit]) {
  const ctx = await testApp(actor, true, true)
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  const ids = ['design', 'dev']
  let queue = Promise.resolve()
  function as(identity, run) {
    const result = queue.then(() => {
      ctx.setActor(identity)
      return run()
    })
    queue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const userId = request.headers.get('x-test-reviewer')
      if (!ids.includes(userId)) return new Response(null, { status: 401 })
      return as({ userId, name: userId, email: userId + '@example.org' }, () =>
        ctx.app.fetch(request)
      )
    }
  })
  try {
    const { document: doc } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Campaign preview' }
    })
    const path = '/api/presentations/manage/' + doc.id
    const post = (suffix, body) =>
      as(actor, () =>
        ctx.app.request(path + suffix, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
      )
    const pages = await Promise.all(
      ids.map((userId) =>
        browser.newPage({ locale: 'en-US', extraHTTPHeaders: { 'x-test-reviewer': userId } })
      )
    )
    const image = await pages[0].evaluate(() => document.createElement('canvas').toDataURL())
    const { token } = await (await post('', [{ image, links: [] }])).json()
    const password = 'Guest review 224'
    const base = server.url.href + 'api/presentations/' + token + '/'
    assert.equal(
      (await post('/guest', { token, password, guestId: ids, previousGuestIds: [] })).status,
      200
    )
    const active = (page) => page.frameLocator('iframe').locator('img').first().waitFor()
    await Promise.all(
      pages.map(async (page) => {
        page.setDefaultTimeout(20000)
        await page.goto(base + 'play')
        await page.getByLabel('Link password').fill(password)
        await page.getByText('Open prototype').click()
        await active(page)
      })
    )
    const [design, dev] = pages
    const original = await dev.frameLocator('iframe').locator('img').first().elementHandle()
    const since = performance.now()
    assert.equal(
      (await post('/guest', { token, guestId: ['dev'], previousGuestIds: ids })).status,
      200
    )
    assert.equal(
      (await post('/guest', { token, guestId: ['design'], previousGuestIds: ids })).status,
      404
    )
    await design.locator('iframe').waitFor({ state: 'detached' })
    const detached = Math.ceil(performance.now() - since)
    assert.equal((await design.reload()).status(), 404)
    const read = (page) => page.evaluate(async (url) => (await fetch(url)).status, base + '0')
    assert.equal(await read(design), 404)
    assert.equal(await read(dev), 200)
    assert.equal(await original.evaluate((el) => el.isConnected), true)
    await active(dev)
    assert.equal((await dev.reload()).status(), 200)
    await active(dev)
    process.stdout.write(
      JSON.stringify({ browser: engine.name(), detached, design: 404, dev: 200 }) + '\n'
    )
  } finally {
    await browser.close()
    server.stop(true)
    await queue
    await ctx.runtime.close()
  }
}
