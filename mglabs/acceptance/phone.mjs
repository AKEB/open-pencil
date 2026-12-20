import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { chromium } from '@playwright/test'
import { encode } from 'js-base64'

import { studio, localPlan } from '../mobile.mjs'

assert.match(process.env.ANDROID_SERIAL ?? '', /^emulator-\d+$/)
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim()
const shell = (...args) => adb('shell', ...args)
const prompt =
  'Create a consultation booking form. Exactly two fields Visitor and Date. Use Date for dateField. Review before confirmation, receipt Booked.'
const generated = await localPlan(prompt)
assert.deepEqual(generated.fields, ['Visitor', 'Date'])
const dir = mkdtempSync(join(tmpdir(), 'phone-'))
const file = join(dir, 'release.json')
const read = () => JSON.parse(readFileSync(file, 'utf8'))
writeFileSync(
  file,
  JSON.stringify({
    config: {
      project: 'studio',
      mode: 'published',
      release: 'first',
      enabled: true,
      acceptOrders: true
    },
    plan: { title: 'Original', button: 'Send', fields: ['Question'] }
  })
)
const origin = 'http://127.0.0.1:28498'
const author = crypto.randomUUID()
const service = studio(
  file,
  origin,
  () => JSON.stringify({ designer: author }),
  async (text) => {
    assert.equal(text, prompt)
    return generated
  }
)
// The test proxy supplies a disposable identity to this one local service.
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 28498,
  fetch(req) {
    req.headers.set('Authorization', 'Basic ' + encode('designer:' + author))
    return service(req)
  }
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
  const button = async (text) => page.getByRole('button', { name: text }).click()
  const task = page.locator('[name=prompt]')
  await task.waitFor()
  const box = await task.boundingBox()
  const ratio = await page.evaluate(() => devicePixelRatio)
  shell(
    'input',
    'tap',
    String(Math.round((box.x + 30) * ratio)),
    String(Math.round((box.y + 40) * ratio))
  )
  await delay(settleMs)
  assert.match(shell('dumpsys', 'input_method'), /mInputShown=true|isInputShown=true/)
  await task.fill(prompt)
  shell('input', 'keyevent', 'BACK')
  await button('Создать черновик')
  await page.getByText('Черновик не опубликован').waitFor()
  const area = page.locator('[name=plan]')
  const plan = JSON.parse(await area.inputValue())
  assert.deepEqual(plan.fields, generated.fields)
  await area.fill(JSON.stringify({ ...plan, title: 'Booking phone' }))
  shell('wm', 'user-rotation', 'lock', '1')
  await page.waitForFunction(() => innerWidth > innerHeight)
  assert.equal(JSON.parse(await area.inputValue()).title, 'Booking phone')
  shell('wm', 'user-rotation', 'lock', '0')
  await page.waitForFunction(() => innerWidth < innerHeight)
  await button('Проверить перед публикацией')
  await page.getByText('Подтвердить публикацию').waitFor()
  assert.equal(read().config.release, 'first')
  await button('Подтвердить публикацию')
  await page.getByText('Опубликовано').waitFor()
  assert.equal(read().plan.title, 'Booking phone')
  assert.equal(read().history[0].author, 'designer')
  await page.goto(origin + '/history')
  await button('Проверить откат к first')
  assert.equal(read().plan.title, 'Booking phone')
  await button('Подтвердить публикацию')
  await page.getByText('Опубликовано').waitFor()
  assert.equal(read().plan.title, 'Original')
  assert.notEqual(read().config.release, 'first')
  assert.equal(read().history[0].restored, 'first')
  process.stdout.write(
    'PASS Android IME, local plan, edit, rotation, review, publish, history, rollback\n'
  )
} finally {
  await browser?.close()
  if (port) adb('forward', '--remove', 'tcp:' + port)
  adb('reverse', '--remove', 'tcp:28498')
  shell('wm', 'user-rotation', 'free')
  shell('settings', 'put', 'secure', 'show_ime_with_hard_keyboard', old)
  await server.stop(true)
  rmSync(dir, { recursive: true, force: true })
}
