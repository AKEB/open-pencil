import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

import { chromium } from '@playwright/test'

const port = Number(process.env.SOAK_PORT ?? 17979)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port')
const origin = (process.env.SOAK_IPV4 === '1' ? 'http://127.0.0.1:' : 'http://localhost:') + port
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
// Sample only this automation browser's processes. Summed RSS includes shared pages.
const cdp = await browser.newBrowserCDPSession()
let peakRSSKiB = 0
async function sampleRSS() {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  const pids = processInfo.map((p) => p.id).filter((pid) => pid > 0)
  if (!pids.length) return
  const { stdout } = await promisify(execFile)('ps', ['-o', 'rss=', '-p', pids.join(',')])
  peakRSSKiB = Math.max(
    peakRSSKiB,
    stdout
      .trim()
      .split(/\s+/)
      .reduce((sum, x) => sum + Number(x), 0)
  )
}
let reading
const SAMPLE_MS = 1000
const sampler = setInterval(() => {
  if (!reading)
    reading = sampleRSS()
      .catch(() => {
        sampleErrors++
      })
      .finally(() => {
        reading = undefined
      })
}, SAMPLE_MS)
let sampleErrors = 0
const page = await browser.newPage({
  storageState: {
    cookies: [],
    origins: [
      {
        origin,
        localStorage: [
          {
            name: 'open-pencil:preferences:v1',
            value: JSON.stringify({ version: 1, onboarding: { aiSetup: 'done' } })
          }
        ]
      }
    ]
  },
  viewport: { width: 1440, height: 900 }
})
const id = (name) => page.locator('[data-test-id="' + name + '"]:visible').last()
const layer = (name) =>
  page.locator('[data-test-id="layers-item"]').filter({ hasText: name }).first()
page.setDefaultTimeout(60000)
const errors = []
page.on('console', (msg) => {
  if (msg.type() === 'error' && msg.text().includes('Failed to open')) errors.push('Open failed')
})
page.on('pageerror', (e) => errors.push(e.name))
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Saved.fig' : undefined))
async function open(bytes, name) {
  await page
    .locator('[data-test-id="canvas-element"]:visible,[data-test-id="recent-files-home"]:visible')
    .first()
    .waitFor()
  // The tab can detach while Playwright transfers a large file. The shell owns
  // the window drop listener, independent of which canvas is mounted.
  await page.evaluate(
    ({ data, name }) => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File([new Uint8Array(data)], name))
      for (const type of ['dragover', 'drop'])
        window.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: 500,
            clientY: 300,
            dataTransfer
          })
        )
    },
    { data: Array.from(bytes), name }
  )
  await layer('Catalog').waitFor()
}
const start = Date.now()
const durations = []
const limit = Number(process.argv[2] ?? 3600)
const percentile = (a) => a.slice().sort((x, y) => x - y)[Math.ceil(a.length * 0.95) - 1]
try {
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined
  })
  await page.goto(origin + '/?test')
  let iteration = 0
  do {
    const sizes = ['1000-100', '1000-1000', '10000-100', '10000-1000', '20000-100', '20000-1000']
    const size = sizes[iteration % sizes.length]
    const bytes = await readFile('scratch/load79/' + size + '.fig')
    const first = performance.now()
    await open(bytes, 'Catalog-' + iteration + '.fig')
    const opened = performance.now()
    await layer('Catalog').click()
    await id('mode-inspect').click()
    await id('handoff-search').fill('Receipt')
    await id('dev-inspect')
      .getByRole('button', { name: /Receipt/ })
      .first()
      .click()
    await id('mode-design').click()
    const compareStart = performance.now()
    await layer('Receipt').click()
    await id('mode-inspect').click()
    await id('baseline-author').fill('Pilot')
    await id('baseline-save').click()
    await id('compare-open').click()
    await id('dev-compare').waitFor()
    await id('compare-plus').click()
    await page.keyboard.press('Escape')
    await id('dev-compare').waitFor({ state: 'hidden' })
    await id('mode-design').click()
    const compareMs = Math.round(performance.now() - compareStart)
    await layer('Catalog').click()
    await id('mode-prototype').click()
    await id('prototype-play').click()
    await id('prototype-player').getByRole('img', { name: 'Catalog' }).click()
    await id('prototype-player').getByRole('img', { name: 'Receipt' }).waitFor()
    await page.keyboard.press('Escape')
    await id('mode-design').click()
    const samples = await page.evaluate(async () => {
      const times = [],
        frames = []
      const raf = () =>
        new Promise((resolve) => {
          requestAnimationFrame(resolve)
        })
      let last = await raf()
      for (let i = 0; i < 30; i++) {
        const before = performance.now()
        document.querySelectorAll('[data-test-id=layers-item]')[i % 2].click()
        const now = await raf()
        frames.push(now - last)
        times.push(performance.now() - before)
        last = now
      }
      return { times, frames, heap: performance.memory?.usedJSHeapSize }
    })
    const [saved] = await Promise.all([
      page.waitForEvent('download'),
      page.keyboard.press('Meta+Shift+s')
    ])
    const exported = await readFile(await saved.path())
    await saved.delete()
    await id('tabbar-close').click()
    await layer('Catalog').waitFor({ state: 'hidden' })
    await page.getByRole('tab', { name: /Catalog-|Reopened-/ }).waitFor({ state: 'detached' })
    await open(exported, 'Reopened-' + iteration + '.fig')
    await page.getByRole('tab', { name: /Reopened/, selected: true }).waitFor()
    await layer('Receipt').waitFor()
    // Exercise the reopened document through the player before closing it.
    await layer('Catalog').click()
    await id('mode-prototype').click()
    await id('prototype-play').click()
    await id('prototype-player').getByRole('img', { name: 'Catalog' }).click()
    await id('prototype-player').getByRole('img', { name: 'Receipt' }).waitFor()
    await page.keyboard.press('Escape')
    await id('mode-design').click()
    assert.deepEqual(errors, [])
    for (const time of samples.times) durations.push(time)
    process.stdout.write(
      String(
        JSON.stringify({
          iteration,
          size,
          compareMs,
          peakRSSKiB,
          sampleErrors,
          openMs: Math.round(opened - first),
          elapsed: Math.ceil((Date.now() - start) / 1000),
          heap: samples.heap,
          p95: percentile(samples.times),
          over33ms: samples.frames.filter((ms) => ms > 33).length
        })
      ) + '\n'
    )
    iteration++
    if (limit === 0) break
    await id('tabbar-close').click()
    await layer('Catalog').waitFor({ state: 'hidden' })
    await page.getByRole('tab', { name: /Catalog-|Reopened-/ }).waitFor({ state: 'detached' })
  } while (iteration < 30 || Date.now() - start < limit * 1000)
  process.stdout.write(
    String(JSON.stringify({ iterations: iteration, p95: percentile(durations) })) + '\n'
  )
} finally {
  clearInterval(sampler)
  await reading
  await browser.close()
}
