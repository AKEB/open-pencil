// Opt-in CLI measurement. Measure a bounded batch before placing the groups,
// so a change in text width also updates rotated group bounds.
import { chromium } from '@playwright/test'

export async function measureXD(convert) {
  const requests = []
  let characters = 0
  const initial = convert((spec) => {
    characters += spec.text.length
    if (
      characters > 2000000 ||
      requests.length >= 10000 ||
      typeof spec.family !== 'string' ||
      spec.family.length > 255
    )
      throw new Error('Text measurement limit exceeded')
    requests.push(spec)
  })
  if (!requests.length) return initial
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ offline: true })
    const metrics = await page.evaluate((items) => {
      const ctx = document.createElement('canvas').getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      return items.map(({ family, italic, fontWeight, size, text }) => {
        ctx.font = '10px sans-serif'
        ctx.font =
          (italic ? 'italic ' : '') + fontWeight + ' ' + size + 'px ' + JSON.stringify(family)
        const measured = ctx.measureText(text)
        return {
          width: measured.width,
          ascent: measured.fontBoundingBoxAscent,
          descent: measured.fontBoundingBoxDescent
        }
      })
    }, requests)
    let index = 0
    return convert(() => metrics[index++])
  } finally {
    await browser.close()
  }
}
