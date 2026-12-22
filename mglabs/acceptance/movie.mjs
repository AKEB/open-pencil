import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

import { chromium, webkit } from '@playwright/test'

import { repoPath } from '@open-pencil/test-support/paths'

const bundle = await Bun.build({
  entrypoints: [repoPath('src/app/editor/handoff/record-motion.ts')],
  target: 'browser',
  minify: false
})
if (!bundle.success) throw new Error(String(bundle.logs[0]))
const code = await bundle.outputs[0].text()
function soundSample() {
  const wav = Buffer.alloc(8044)
  wav.write('RIFF')
  wav.writeUInt32LE(8036, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(8000, 40)
  return wav
}
const wav = soundSample()
for (let i = 0; i < 4000; i++)
  wav.writeInt16LE(Math.round(16000 * Math.sin((i * Math.PI) / 10)), 44 + 2 * i)
// Includes startup plus one second of raw video on slower machines.
const uhd = process.argv[3] === '--4k'
const duration = process.argv.includes('--long') ? 30000 : 1000
const movieDeadlineMs = (uhd ? 150000 : 30000) + duration * 3
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  const timeout = setTimeout(() => void browser.close(), movieDeadlineMs)
  try {
    const page = await browser.newPage()
    page.on('pageerror', (e) => process.stderr.write(e.message + '\n'))
    await page.route('http://127.0.0.1:33666/**', (route) =>
      route.fulfill(
        route.request().url().endsWith('.js')
          ? { contentType: 'text/javascript', body: code }
          : {
              contentType: 'text/html',
              body: '<html><button>Start</button><script type="module">import {recordMotion} from "/record.js";window.exportMovie=recordMotion</script></html>'
            }
      )
    )
    await page.goto('http://127.0.0.1:33666/')
    await page.waitForFunction(() => typeof window.exportMovie === 'function', null, {
      timeout: 6000
    })
    await page.getByRole('button').click()
    const data = await page.evaluate(
      async ({ wave, scale, duration }) => {
        const recordMotion = window.exportMovie
        const canvas = document.createElement('canvas')
        canvas.width = 640 * scale
        canvas.height = 360 * scale
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = 'navy'
        ctx.fillRect(0, 0, 120 * scale, canvas.height)
        const img = new Image()
        img.src = canvas.toDataURL()
        await img.decode()
        const context = new AudioContext()
        const sound = {
          context,
          file: new File([Uint8Array.from(wave)], 'tone.wav'),
          volume: 80,
          offset: duration - 760,
          trim: 20,
          length: 300
        }
        const keys = [
          { x: 0, y: 0, opacity: 1, ms: 0 },
          { x: 70, y: 0, opacity: 1, ms: duration }
        ]
        const bytes = await recordMotion(img, keys, 'mp4', new AbortController().signal, 60, sound)
        await context.close()
        return Array.from(bytes)
      },
      { wave: Array.from(wav), duration, scale: uhd ? 6 : 1 }
    )
    const file = process.argv[2] + '/' + engine.name() + '.mp4'
    assert.ok(data.length > 1000)
    await writeFile(file, Uint8Array.from(data), { flag: 'wx' })
    process.stdout.write(file + ' complete\n')
  } finally {
    clearTimeout(timeout)
    await browser.close()
  }
}
