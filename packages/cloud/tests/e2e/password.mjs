import assert from 'node:assert/strict'

import { actor, testApp } from '#cloud-tests/integration/server/documents/publication-context'
import { chromium, webkit } from '@playwright/test'

for (const engine of [chromium, webkit]) {
  const ctx = await testApp(actor, true, true)
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(12000)
    const { document: doc } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Draft' }
    })
    const path = '/api/presentations/manage/' + doc.id
    const post = (url, data) =>
      ctx.app.request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })
    const image = await page.evaluate(() => document.createElement('canvas').toDataURL())
    const { token } = await (await post(path, [{ image, links: [] }])).json()
    const grant = 'Campaign trial 47'
    const invite = async (password) => {
      ctx.setActor(actor)
      assert.equal(
        (await post(path + '/guest', { token, guestId: 'visitor', password })).status,
        200
      )
      ctx.setActor({ userId: 'visitor', name: 'Visitor', email: 'visitor@example.org' })
    }
    await invite(grant)
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => ctx.app.fetch(request)
    })
    try {
      const base = server.url.href + 'api/presentations/' + token + '/'
      const open = async (password) => {
        await page.getByLabel('Link password').fill(password)
        await page.getByText('Open prototype').click()
      }
      await page.goto(base + 'play')
      assert.equal(await page.locator('iframe').count(), 0)
      await open('invalid')
      await page.getByText('Check the link password and access.').waitFor()
      await open(grant)
      await page.frameLocator('iframe').locator('img').first().waitFor()
      assert.equal(await page.evaluate(() => document.cookie.includes('presentation-')), false)
      assert.ok(!page.url().includes(grant))
      const old = await page.context().cookies()
      await invite('Replacement 82')
      await page.locator('iframe').waitFor({ state: 'detached' })
      await page.reload()
      await page.getByLabel('Link password').waitFor()
      await open('Replacement 82')
      await page.frameLocator('iframe').locator('img').first().waitFor()
      assert.equal(
        (
          await fetch(base + '0', {
            headers: { cookie: old.map((c) => c.name + '=' + c.value).join('; ') }
          })
        ).status,
        403
      )
      process.stdout.write(engine.name() + ' password change passed\n')
    } finally {
      server.stop(true)
    }
  } finally {
    await browser.close()
    await ctx.runtime.close()
  }
}
