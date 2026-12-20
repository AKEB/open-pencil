import { offlineHTML } from '@/app/editor/handoff/offline'

import { expect, test } from '#tests/e2e/fixtures'
test('T111 · reconnecting a held controller or returning from another window does not approve an order', async ({
  browser
}) => {
  const page = await browser.newPage({ offline: true })
  try {
    const image =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    await page.evaluate(
      () =>
        Object.defineProperty(navigator, 'getGamepads', {
          value: () =>
            document.body.dataset.axis === 'off'
              ? []
              : [
                  {
                    connected: true,
                    id: 'pad',
                    index: 2,
                    mapping: 'standard',
                    buttons: [],
                    axes: [Number(document.body.dataset.axis), 0]
                  }
                ]
        }) && true
    )
    await page.setContent(
      offlineHTML(
        [1, 2, 0].map((to) => ({ image, links: [{ x: 0, y: 0, w: 1, h: 1, to, controller: 15 }] }))
      )
    )
    const axis = async (value: string, event = '') =>
      page.evaluate(
        async ([x, name]) => {
          document.body.dataset.axis = x
          if (name) window.dispatchEvent(new Event(name))
          await new Promise<void>((done) => {
            requestAnimationFrame(() => requestAnimationFrame(() => done()))
          })
        },
        [value, event]
      )
    const slides = page.locator('main')
    await axis('off')
    await axis('1')
    await expect(slides.first()).toBeVisible()
    await axis('0')
    await axis('0.7')
    await axis('0.48')
    await axis('1')
    await expect(slides.nth(1)).toBeVisible()
    await axis('0', 'blur')
    await axis('1')
    await axis('1', 'focus')
    await expect(slides.nth(1)).toBeVisible()
    await axis('0')
    await axis('1')
    await expect(slides.last()).toBeVisible()
  } finally {
    await page.close()
  }
})
test('T111 · a controller trigger near rest cannot confirm twice, even on reconnect', async ({
  browser
}) => {
  const page = await browser.newPage({ offline: true })
  try {
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'getGamepads', {
        value: () => {
          const value = Number(document.body.dataset.trigger)
          return Number.isNaN(value)
            ? []
            : [
                {
                  connected: true,
                  index: 0,
                  id: 'USB',
                  mapping: 'standard',
                  buttons: Array.from({ length: 8 }, (_, i) => ({
                    pressed: (i === 7 && value > 0) || (i === 1 && value >= 0.65),
                    value: i === 7 ? value : 0
                  })),
                  axes: []
                }
              ]
        }
      })
    })
    const image =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    await page.setContent(
      offlineHTML(
        [1, 2, 0].map((to) => ({ image, links: [{ x: 0, y: 0, w: 1, h: 1, to, controller: 7 }] }))
      )
    )
    const pressure = (p: string) =>
      page.evaluate(async (value) => {
        document.body.dataset.trigger = value
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        })
      }, p)
    const slides = page.locator('main')
    for (const p of ['0', '0.25', '0.62']) await pressure(p)
    await expect(slides.first()).toBeVisible()
    for (const p of ['0.7', '0.44', '0.8', 'off', '1']) await pressure(p)
    await expect(slides.nth(1)).toBeVisible()
    await pressure('0.3')
    await pressure('0.9')
    await expect(slides.last()).toBeVisible()
  } finally {
    await page.close()
  }
})
