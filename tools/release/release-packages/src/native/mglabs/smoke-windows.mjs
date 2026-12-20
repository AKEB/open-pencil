// Exercise the packaged WebView2 via the same shortcuts a designer uses. Only the
// disposable test process gets a debugging endpoint on the isolated Windows runner.
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

import { chromium } from '../../../../../../.mglabs-tooling/node_modules/playwright-core/index.mjs'

const { RUNNER_TEMP, INSTALLED_APP } = process.env
const doc = join(RUNNER_TEMP, 'offers.fig')

const layers = '[data-test-id="layers-item"]'
await copyFile('tests/fixtures/handoff/offers.fig', doc)

async function connect(app, port) {
  const url = 'http://127.0.0.1:' + port
  for (let attempt = 0; attempt < 120; attempt++) {
    if (app.exitCode !== null) throw Error('Editor exited: ' + app.exitCode)
    const res = await fetch(url + '/json/version', { signal: AbortSignal.timeout(1000) }).catch(
      () => null
    )
    if (res?.ok) return chromium.connectOverCDP(url, { timeout: 15000 })
    await wait(300)
  }
  spawnSync(
    'pwsh',
    [
      '-NoProfile',
      '-Command',
      `Get-Process -Id ${app.pid} | Select-Object ProcessName,Responding,MainWindowTitle; Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Select-Object ProcessName,Id`
    ],
    { stdio: 'inherit' }
  )
  // WebView2 policies may disable the automation endpoint. In that case
  // use the same native keyboard test as x64, with identical file assertions.
  return null
}

async function save(page, before) {
  if (page) await page.keyboard.press('Control+s')
  for (let attempt = 0; attempt < 100; attempt++) {
    const data = await readFile(doc).catch(() => null)
    if (data && !before.equals(data) && data.includes('canvas.fig')) {
      await wait(300)
      if (data.equals(await readFile(doc))) return
    }
    await wait(200)
  }
  throw Error('The edited document was not written')
}

for (const pass of [1, 2]) {
  const before = await readFile(doc)
  const port = 9320 + pass
  const profile = await mkdtemp(join(RUNNER_TEMP, 'checkout-'))
  const app = spawn(INSTALLED_APP, [doc], {
    stdio: 'inherit',
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port
    }
  })
  let browser
  let page
  try {
    browser = await connect(app, port)
    if (!browser) {
      console.log('No WebView2 endpoint. Using native Windows keyboard input.')
      const native = spawnSync(
        'pwsh',
        [
          '-NoProfile',
          '-File',
          'tools/release/release-packages/src/native/mglabs/order-keys.ps1',
          String(app.pid)
        ],
        { stdio: 'inherit' }
      )
      if (native.status !== 0) throw Error('Native input failed')
    } else {
      const context = browser.contexts()[0]
      page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 15000 }))
      page.on('pageerror', (err) => console.error(err.message.slice(0, 250)))
      await page.bringToFront()
      const offers = page.locator(layers).filter({ hasText: 'Offers' })
      await offers.nth(pass - 1).waitFor({ timeout: 45000 })
      await page.locator('[data-test-id="canvas-loading"]').waitFor({ state: 'hidden' })
      console.log('Opened order', pass, await page.locator(layers).allTextContents())
      await page.keyboard.press('Escape')
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Control+d')
      await offers.nth(pass * 2 - 1).waitFor({ timeout: 15000 })
      console.log('Duplicated', await page.locator(layers).allTextContents())
    }
    await save(page, before)
    await copyFile(doc, join(RUNNER_TEMP, 'pass-' + pass + '.fig'))
    console.log('Saved order', pass)
  } catch (error) {
    if (page && !page.isClosed()) {
      console.error(
        'Editor UI:',
        (await page.locator('body').innerText({ timeout: 3000 })).slice(0, 700)
      )
    }
    throw error
  } finally {
    await browser?.close()
    if (app.exitCode === null && app.signalCode === null) {
      const exited = once(app, 'exit')
      app.kill()
      await exited
    }
  }
}
