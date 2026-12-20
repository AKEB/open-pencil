import assert from 'node:assert/strict'

import { actor, testApp } from '#cloud-tests/integration/server/documents/publication-context'
import { chromium, webkit } from '@playwright/test'

const guest = { userId: 'guest', name: 'Visitor', email: 'visitor@example.org' }
for (const engine of [chromium, webkit]) {
  const ctx = await testApp(actor, true)
  try {
    const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 800 } })
      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      const image = await page.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = 320
        canvas.height = 440
        return canvas.toDataURL()
      })
      const { document: doc } = await ctx.api.documents.create({
        params: { workspaceId: ctx.workspaceId },
        body: { name: 'Confidential order' }
      })
      const path = '/api/presentations/manage/' + doc.id
      const post = (suffix, data) =>
        ctx.app.request(path + suffix, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        })
      const hot = { x: 5, y: 60, w: 80, h: 12 }
      const fields = [
        { x: 5, y: 10, w: 80, h: 12, slot: 6 },
        { x: 5, y: 25, w: 80, h: 12, slot: 5 }
      ]
      const response = await post('', {
        hours: 1,
        screens: [
          {
            image,
            fields: [
              { x: 5, y: 10, w: 80, h: 12, slot: 6 },
              {
                x: 5,
                y: 24,
                w: 80,
                h: 32,
                slot: 5,
                rows: [
                  ['Product', 'Price'],
                  ['Orange', '200'],
                  ['</script><b>A</b>', '100']
                ]
              }
            ],
            links: [
              { ...hot, to: 1, overlay: true },
              { ...hot, to: 1, overlay: true, key: 65 }
            ]
          },
          { image, fields, outside: true, links: [{ ...hot, to: 2, overlay: true, swap: true }] },
          { image, fields, links: [{ ...hot, to: -1 }] }
        ]
      })
      assert.equal(response.status, 200)
      const { token } = await response.json()
      assert.equal((await post('/guest', { token, guestId: guest.userId })).status, 200)
      ctx.setActor(guest)
      const legacy = await ctx.app.request('/api/presentations/' + token + '/1?layers=0', {
        headers: { 'sec-fetch-dest': 'document' }
      })
      assert.equal(legacy.status, 302)
      const location = legacy.headers.get('location')
      assert.equal(location, '/api/presentations/' + token + '/play?start=1&layers=0')
      const requests = []
      await page.context().route('**/*', async (route) => {
        const url = new URL(route.request().url())
        if (url.origin !== 'https://preview.invalid') return route.abort()
        requests.push(url.pathname + url.search + (route.request().postData() ?? ''))
        const result = await ctx.app.request(url.pathname + url.search)
        return route.fulfill({
          status: result.status,
          headers: Object.fromEntries(result.headers),
          body: await result.text()
        })
      })
      const root = 'https://preview.invalid/api/presentations/' + token + '/'
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        await page.goto(root + '0')
        const search = page.getByRole('searchbox')
        assert.equal(await page.getByRole('row').count(), 3)
        const product = page.getByLabel('Filter by Product')
        const price = page.getByLabel('Filter by Price')
        await product.selectOption({ label: 'Orange' })
        await price.selectOption({ label: '100' })
        assert.equal(await page.getByRole('row').count(), 1)
        await price.selectOption({ label: '200' })
        assert.equal(await page.getByRole('row').count(), 2)
        await search.fill('oRange')
        assert.equal(await page.getByRole('row').count(), 2)
        assert.equal(await page.locator('b').count(), 0)
        const orange = page.getByRole('row', { name: /Orange/ })
        await orange.press('Space')
        assert.equal(await orange.getAttribute('aria-selected'), 'true')
        const name = page.getByRole('textbox', { name: 'Demo 1' })
        assert.equal(await name.inputValue(), '200')
        await orange.press('Enter')
        assert.equal(await name.inputValue(), '')
        await name.click()
        await page.keyboard.type('Ada')
        assert.equal(await name.inputValue(), 'Ada')
        await page.keyboard.press('Escape')
        await page.getByRole('link', { name: 'Screen 2' }).click()
        await page.waitForURL(root + '1?layers=0')
        assert.equal(await page.locator('img').count(), 2)
        await page.getByRole('link', { name: 'Screen 3' }).click()
        await page.waitForURL(root + '2?layers=0')
        assert.equal(await page.locator('img').count(), 2)
        await page.keyboard.press('Escape')
        await page.waitForURL(root + '0')
        assert.equal(await name.inputValue(), '')
        assert.ok(requests.every((p) => !p.includes('Ada')))
        assert.equal((await page.content()).includes('Confidential order'), false)
      }
      page.on('pageerror', (error) => process.stderr.write(error.message + '\n'))
      const bookmark = await context.newPage()
      assert.equal((await bookmark.goto('https://preview.invalid' + location)).status(), 200)
      await bookmark.frameLocator('iframe').getByRole('link', { name: 'Screen 3' }).waitFor()
      assert.equal(await bookmark.frameLocator('iframe').locator('img').count(), 2)
      const player = root + 'play'
      assert.equal((await page.goto(player)).status(), 200)
      const frame = page.frameLocator('iframe')
      const item = frame.getByLabel('Demo 2')
      const price = frame.getByLabel('Demo 1')
      await frame.getByRole('row', { name: /Orange/ }).press('Space')
      await price.fill('Ada private')
      await frame.getByRole('link', { name: 'Screen 2' }).click()
      await item.waitFor()
      assert.equal(await item.inputValue(), 'Orange')
      assert.equal(await price.inputValue(), 'Ada private')
      for (const [width, height] of [
        [280, 900],
        [1180, 320],
        [844, 390],
        [320, 640],
        [1440, 800]
      ]) {
        await page.setViewportSize({ width, height })
        const next = frame.getByRole('link', { name: 'Screen 3' })
        await next.click({ trial: true })
        const bounds = await next.boundingBox()
        assert.ok(
          bounds &&
            bounds.x >= 0 &&
            bounds.y >= 0 &&
            bounds.x + bounds.width <= width &&
            bounds.y + bounds.height <= height
        )
        assert.equal(await price.inputValue(), 'Ada private')
      }
      await price.fill('Ada revised')
      await frame.getByRole('link', { name: 'Screen 3' }).click()
      await frame.getByRole('link', { name: 'Back' }).waitFor()
      assert.equal(await price.inputValue(), 'Ada revised')
      await frame.getByRole('link', { name: 'Back' }).press('Escape')
      await frame.getByRole('searchbox').waitFor()
      assert.equal(await price.inputValue(), 'Ada revised')
      const other = await page.context().newPage()
      await other.goto(player)
      assert.equal(await other.frameLocator('iframe').getByLabel('Demo 1').inputValue(), '')
      await other.close()
      assert.equal(await price.inputValue(), 'Ada revised')
      assert.ok(requests.every((path) => !path.includes('Ada') && !path.includes('Orange')))
      await page.getByRole('button', { name: 'Restart' }).click()
      await page.waitForFunction(() => document.querySelector('iframe')?.dataset.ready === 'true')
      assert.equal(await price.inputValue(), '')
      ctx.setActor(actor)
      assert.equal((await post('/guest', { token, guestId: null })).status, 200)
      ctx.setActor(guest)
      await page.locator('iframe').waitFor({ state: 'detached' })
      await bookmark.bringToFront()
      await bookmark.locator('iframe').waitFor({ state: 'detached', timeout: 12000 })
      assert.equal((await bookmark.reload()).status(), 404)
      await bookmark.close()
      assert.equal(
        (await ctx.app.request('/api/presentations/' + token + '/play?check=1')).status,
        404
      )
      assert.equal((await page.reload()).status(), 404)
      process.stdout.write(engine.name() + ' guest flow passed\n')
    } finally {
      await browser.close()
    }
  } finally {
    await ctx.runtime.close()
  }
}
