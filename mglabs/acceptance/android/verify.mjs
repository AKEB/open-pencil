import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { chromium } from '@playwright/test'

// Compare the Android framebuffer with the design specification, independently of the exporter.
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ offline: true })
  const actual = await page.evaluate(
    async (data) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }))
      const canvas = new OffscreenCanvas(320, 340)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, -160)
      const pixels = ctx.getImageData(0, 0, 320, 340).data
      function pixel(x, y) {
        const offset = 4 * (x + y * 320)
        return pixels[offset] * 65536 + pixels[offset + 1] * 256 + pixels[offset + 2]
      }
      const colors = [0xff0000, 0x00ff00, 0x0000ff]
      const badges = []
      for (let y = 70; y < 340; y++) {
        for (let x = 0; x < 320; x++) {
          const color = pixel(x, y)
          if (
            !colors.includes(color) ||
            (x && pixel(x - 1, y) === color) ||
            pixel(x, y - 1) === color
          )
            continue
          let w = 0,
            h = 0
          while (x + w < 320 && pixel(x + w, y) === color) w++
          while (y + h < 340 && pixel(x + w - 1, y + h) === color) h++
          if (w > 45 && h > 18) badges.push([colors.indexOf(color), x, y, w, h])
        }
      }
      const textRows = []
      for (let y = 0; y < 60; y++) {
        if (Array.from({ length: 204 }, (_, i) => pixel(12 + i, y)).includes(0xffffff))
          textRows.push(y)
      }
      const lines = textRows.filter((y, i) => !i || y - textRows[i - 1] > 3)
      return {
        badges,
        lines,
        checkout: [pixel(0, 30), pixel(319, 30), pixel(180, 59), pixel(180, 60)]
      }
    },
    [...(await readFile(process.argv[2]))]
  )
  assert.deepEqual(actual.badges, [
    [0, 0, 70, 80, 24],
    [1, 0, 106, 80, 24],
    [2, 0, 142, 80, 24],
    [0, 0, 180, 80, 24],
    [1, 88, 180, 80, 24],
    [2, 0, 216, 80, 24],
    [0, 0, 290, 80, 24],
    [1, 88, 290, 80, 24],
    [2, 176, 290, 80, 24]
  ])
  assert.equal(actual.lines.length, 2)
  assert.deepEqual(actual.checkout, [0x1a4d66, 0x1a4d66, 0x1a4d66, 0xfafafa])
  process.stdout.write(JSON.stringify(actual) + '\n')
} finally {
  await browser.close()
}
