import assert from 'node:assert/strict'

import { presentationControls } from '#cloud/server/app/presentation/controls'
import { chromium, webkit } from '@playwright/test'
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    await page.route('https://preview.invalid/**', (route) => {
      const path = new URL(route.request().url()).pathname
      let markup = 'Paid'
      if (path === '/start')
        markup =
          '<a hidden data-key="65" href="/confirm"></a><a draggable="false" data-drag="1" href="/confirm">Swipe</a>'
      else if (path === '/field')
        markup = '<input autocomplete="off"><a hidden data-key="65" href="/next"></a>'
      else if (path === '/dialog') markup = '<a hidden data-escape="1" href="/catalog"></a>'
      else if (path === '/catalog')
        markup = '<a hidden data-scroll="39" data-key="39" href="/next"></a>'
      else if (path === '/confirm') markup = '<a hidden data-timer="150" href="/receipt"></a>'
      return route.fulfill({
        contentType: 'text/html',
        headers: {
          'Content-Security-Policy':
            "default-src 'none'; script-src 'nonce-abcdef123456'; sandbox allow-scripts allow-top-navigation-by-user-activation"
        },
        body: markup + '<script nonce="abcdef123456">' + presentationControls + '</script>'
      })
    })
    await page.goto('https://preview.invalid/start')
    await page.goto('https://preview.invalid/field')
    await page.locator('input').click()
    await page.keyboard.type('Ada')
    assert.equal(await page.locator('input').inputValue(), 'Ada')
    await page.keyboard.press('Escape')
    await page.keyboard.press('a')
    await page.waitForURL('**/next')
    await page.goto('https://preview.invalid/dialog')
    await page.keyboard.press('Escape')
    await page.waitForURL('**/catalog')
    await page.mouse.move(160, 160)
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
        })
    )
    await page.mouse.wheel(330, 0)
    await page.waitForURL('**/next')
    await page.goto('https://preview.invalid/start')
    await page.keyboard.press('a')
    await page.waitForURL('**/receipt?auto=1')
    await page.goto('https://preview.invalid/start')
    await page.mouse.move(16, 16)
    await page.mouse.down()
    await page.mouse.move(95, 16)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.mouse.up()
    assert.equal(new URL(page.url()).pathname, '/start')
    await page.mouse.move(16, 16)
    await page.mouse.down()
    await page.mouse.move(97, 16)
    await page.evaluate(() =>
      document.body.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerType: 'touch',
          pointerId: 123,
          isPrimary: false,
          bubbles: true
        })
      )
    )
    await page.mouse.up()
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
        })
    )
    assert.equal(new URL(page.url()).pathname, '/start')
    await page.mouse.move(16, 16)
    await page.mouse.down()
    await page.mouse.move(95, 16)
    await page.mouse.up()
    await page.waitForURL('**/receipt?auto=1')
    process.stdout.write(
      [engine.name(), 'dialog, wheel, keyboard, interruption, retry and timed receipt passed'].join(
        ' '
      ) + '\n'
    )
  } finally {
    await browser.close()
  }
}
