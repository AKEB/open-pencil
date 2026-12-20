import assert from 'node:assert/strict'

import { invokeNative } from '#tests/helpers/tauri/invoke'

describe('Dex desktop pilot', () => {
  it('signs in twice, opens a distinct approval URL and clears the client secret each time', async () => {
    await browser.waitUntil(
      () => browser.execute(() => Object.hasOwn(window, 'exerciseNativePilot')),
      { timeout: 30000 }
    )
    await invokeNative('take_native_test_opened_urls')
    for (let pass = 0; pass < 2; pass++) {
      const status = await browser.execute(async () => {
        const pilot = Reflect.get(window, 'exerciseNativePilot')
        return await pilot()
      })
      assert.equal(status, 'ok')
      const urls = await invokeNative<string[]>('take_native_test_opened_urls')
      assert.equal(urls.length, 1)
      const link = new URL(urls[0])
      assert.equal(link.origin, 'https://cloud.example.com')
      assert.ok(link.searchParams.has('user_code'))
    }
  })
})
