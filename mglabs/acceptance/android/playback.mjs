import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

import { chromium } from '@playwright/test'

import { imageDataURL } from '@open-pencil/scene-graph/images'
import { repoPath } from '@open-pencil/test-support/paths'

import { offlineHTML } from '@/app/editor/handoff/offline'

assert.match(process.env.ANDROID_SERIAL ?? '', /^emulator-\d+$/)
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim()
const shell = (...args) => adb('shell', ...args)

// Exercise the browser file reader used by the prototype panel on the supplied movie.
async function encodeMovie() {
  const instance = await chromium.launch({ channel: 'chrome' })
  try {
    const tab = await instance.newPage()
    return await tab.evaluate(
      async (data) => {
        const r = new FileReader()
        const result = new Promise((resolve, reject) => {
          r.onload = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        })
        r.readAsDataURL(new Blob([Uint8Array.from(data)], { type: 'video/mp4' }))
        return result
      },
      Array.from(readFileSync(process.argv[2]))
    )
  } finally {
    await instance.close()
  }
}
const media = {
  data: await encodeMovie(),
  cue: 0,
  captions: '0 0.4 Start\n0.4 1 Payment',
  loop: true,
  levels: { exposure: 0, contrast: 0, saturation: -1 }
}
const html = offlineHTML([
  {
    media,
    image: imageDataURL(readFileSync(repoPath('tests/fixtures/vectorize/pilot_avatar.png'))),
    links: []
  }
])
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 28498,
  fetch: () => new Response(html, { headers: { 'Content-Type': 'text/html;charset=utf-8' } })
})
let port, browser
const settleMs = 1500
const old = shell('settings', 'get', 'secure', 'show_ime_with_hard_keyboard')
try {
  adb('reverse', 'tcp:28498', 'tcp:28498')
  shell('settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1')
  shell('wm', 'user-rotation', 'lock', '0')
  shell('am', 'force-stop', 'studio.pilot')
  shell('am', 'start', '-W', '-n', 'studio.pilot/.Phone')
  await delay(settleMs)
  const pid = shell('pidof', 'studio.pilot')
  assert.match(pid, /^\d+$/)
  port = adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid)
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
  const page = browser.contexts()[0].pages()[0]
  page.setDefaultTimeout(9000)

  const v = page.locator('video')
  await v.waitFor()
  await page.waitForFunction(
    () => document.querySelector('video').textTracks[0]?.cues?.length === 2
  )
  // A tap activates audio playback in Android WebView.
  await v.evaluate((el) => el.addEventListener('click', () => el.play(), { once: true }))
  await v.click({ position: { x: 22, y: 18 } })
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.15)
  const status = await v.evaluate((el) => {
    el.pause()
    el.currentTime = 0.65
    return [el.paused, el.loop, el.videoWidth, el.style.filter]
  })
  assert.deepEqual(status, [true, true, 640, 'brightness(1) contrast(1) saturate(0)'])
  await page.waitForFunction(
    () => document.querySelector('video').textTracks[0].activeCues[0]?.text === 'Payment'
  )
  await v.evaluate((el) => {
    el.addEventListener('seeked', () => {
      if (el.currentTime < 0.2) el.dataset.looped = 'yes'
    })
    return el.play()
  })
  await page.waitForFunction(() => document.querySelector('video').dataset.looped === 'yes')
  const decoded = await v.evaluate((el) => el.webkitAudioDecodedByteCount)
  assert.ok(decoded > 0)
  process.stdout.write(
    'PASS Android offline MP4, seek, pause, captions, loop. Audio bytes reported: ' + decoded + '\n'
  )
} finally {
  await browser?.close()
  if (port) adb('forward', '--remove', 'tcp:' + port)
  adb('reverse', '--remove', 'tcp:28498')
  shell('wm', 'user-rotation', 'free')
  shell('settings', 'put', 'secure', 'show_ime_with_hard_keyboard', old)
  await server.stop(true)
}
