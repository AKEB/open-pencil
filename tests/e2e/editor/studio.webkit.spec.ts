import { readFile } from 'node:fs/promises'

import { repoPath } from '@open-pencil/test-support/paths'

import { expect, test } from '#tests/e2e/fixtures'
import { setupHandoff } from '#tests/helpers/handoff'
const { editor, id, inspect } = setupHandoff()
test('B94d · separate device constraints survive switching between sizes', async () => {
  await id('mode-inspect').click()
  await inspect('Basket')
  const p = id('layout-preview')
  await p.locator('summary').click()
  const slot = p.getByLabel('Width', { exact: true })
  const w = p.getByLabel('Device width'),
    h = p.getByLabel('Device height')
  for (const [key, x, y] of [
    ['320', '390', '844'],
    ['768', '820', '1180'],
    ['1440', '1512', '982']
  ]) {
    await slot.selectOption(key)
    await w.fill(x)
    await h.fill(y)
    await p.getByLabel('Viewport').selectOption('device')
    await p.getByText('Save device size').click()
  }
  for (const [key, x, y] of [
    ['320', '390', '844'],
    ['768', '820', '1180'],
    ['1440', '1512', '982']
  ]) {
    await slot.selectOption(key)
    await expect(w).toHaveValue(x)
    await expect(h).toHaveValue(y)
    await p.getByText('Preview without saving').click()
    await expect(id('perspective-preview').locator('img')).toBeVisible()
  }
})

test('B97b · a learner reads the second caption after seeking, pauses and plays a graded lesson on repeat', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  const panel = id('prototype-media')
  await panel.locator('summary').first().click()
  await panel.locator('textarea').fill('0 0.4 Intro\n0.4 12 Payment')
  await panel.getByLabel('Loop without navigation').check()
  await panel.locator('input[type=file]').setInputFiles({
    name: 'training.webm',
    mimeType: 'video/webm',
    buffer: await readFile(repoPath('packages/demos/videos/toolbar.webm'))
  })
  const branches = panel.getByTestId('media-branches')
  await branches.locator('summary').click()
  await branches.getByText('Branch from output').click()
  await branches.getByLabel('Channel 1').selectOption('saturation')
  await branches.getByLabel('Amount 1').fill('-1')
  await branches.getByText('Apply branch').click()
  await id('prototype-play').click()
  const movie = id('prototype-player').locator('video')
  await expect(movie).toHaveJSProperty('loop', true)
  await expect
    .poll(() => movie.evaluate((el) => (el as HTMLVideoElement).textTracks[0]?.cues?.length))
    .toBe(2)
  expect(await movie.evaluate((el) => el.style.filter)).toContain('saturate(0)')
  await movie.evaluate(async (el) => {
    const v = el as HTMLVideoElement
    await v.play()
    v.pause()
    v.currentTime = 0.7
  })
  await expect
    .poll(() =>
      movie.evaluate(
        (el) => ((el as HTMLVideoElement).textTracks[0]?.activeCues?.[0] as VTTCue)?.text
      )
    )
    .toBe('Payment')
  await expect(movie).toHaveJSProperty('paused', true)
  await page.keyboard.press('Escape')
})
test('B94 · inspect a tilted card, select a child and reset the preview without resizing the original', async () => {
  await id('mode-inspect').click()
  await inspect('Basket')
  const panel = id('layout-preview')
  await panel.locator('summary').click()
  await panel.getByLabel('Width', { exact: true }).selectOption('768')
  await panel.getByRole('button', { name: 'Preview without saving' }).click()
  const tilted = id('perspective-preview')
  await expect(tilted.locator('img')).toBeVisible()
  await panel.getByLabel('Text scale').selectOption('1.5')
  await expect(tilted).toHaveCount(0)
  await panel.getByLabel('Viewport').selectOption('swap')
  await panel.getByRole('button', { name: 'Preview without saving' }).click()
  await expect(tilted.locator('img')).toBeVisible()
  const rotate = panel.getByRole('slider').first()
  await rotate.press('End')
  await expect(tilted).toHaveCSS('transform', /matrix3d/)
  const item = tilted.getByRole('button').first()
  await item.press('Enter')
  await expect(panel.getByText(/Go to layer ·/)).toBeVisible()
  await expect(item).toHaveClass(/(?:^|\s)ring-accent(?:\s|$)/)
  await panel.getByRole('slider').nth(1).press('Home')
  const [card] = await Promise.all([
    editor.page.waitForEvent('download'),
    panel.getByRole('button', { name: 'Download card HTML' }).click()
  ])
  const content = await readFile(await card.path(), 'utf8')
  expect(content).toContain('rotateY(70deg) rotateX(-70deg)')
  expect(content).not.toContain('Basket')
  await panel.getByRole('slider').nth(2).fill('24')
  const [raster] = await Promise.all([
    editor.page.waitForEvent('download'),
    panel.getByText('Download perspective PNG').click()
  ])
  const bytes = await readFile(await raster.path())
  expect(bytes.subarray(1, 4).toString()).toBe('PNG')
  expect(bytes.readUInt32BE(16)).toBeGreaterThan(10)
  expect(bytes.readUInt32BE(20)).toBeGreaterThan(10)
  await panel.getByRole('button', { name: 'Reset rotation' }).click()
  await expect(rotate).toHaveValue('0')
  await expect(item).not.toHaveClass(/(?:^|\s)ring-accent(?:\s|$)/)
})

test('B100 · click a visible layer on the rotated checkout and place a copy in Design', async () => {
  await id('mode-inspect').click()
  await inspect('Basket')
  const panel = id('layout-preview')
  await panel.locator('summary').click()
  await panel.getByText('Preview without saving').click()
  const preview = id('perspective-preview')
  await expect(preview.locator('img')).toBeVisible()
  const controls = panel.getByRole('slider')
  await controls.nth(0).fill('15')
  await controls.nth(1).fill('10')
  await controls.nth(2).fill('8')
  await preview.scrollIntoViewIfNeeded()
  const box = await preview.getByRole('button', { name: 'Continue' }).boundingBox()
  if (!box) throw new Error('No projected checkout control')
  await editor.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(panel.getByText(/Go to layer ·/)).toBeVisible()
  await panel.getByText('Save perspective').click()
  await panel.getByText('Preview without saving').click()
  await expect(controls.nth(2)).toHaveValue('8')
  await panel.getByText('Place raster copy in Design').click()
  await expect(id('layers-item').filter({ hasText: 'Perspective' }).first()).toBeVisible()
  await expect(id('layers-item').filter({ hasText: 'Basket' }).first()).toBeVisible()
})

test('T200 · publish the reviewed landing page and leave the rest of the document private', async ({
  page
}) => {
  const name = '@site/index/desktop'
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  await page.keyboard.press('Meta+r')
  await id('layers-item-input').fill(name)
  await page.keyboard.press('Enter')
  await id('mode-inspect').click()
  await id('layers-item').filter({ hasText: name }).first().click()
  const site = page.getByText('Static website', { exact: true }).locator('..')
  await page.getByText('Static website', { exact: true }).click()
  await site.getByRole('checkbox', { name: 'index' }).check()
  await site.getByRole('textbox', { name: 'index', exact: true }).fill('July booking')
  await site.getByLabel('Page description').fill('Choose a time')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    site.getByText(/Export selected pages/).click()
  ])
  const bytes = await readFile(await download.path())
  expect(bytes.includes(Buffer.from('July booking'))).toBe(true)
  expect(bytes.includes(Buffer.from('Choose a time'))).toBe(true)
  expect(bytes.includes(Buffer.from('shop.html'))).toBe(false)
  if (process.env.VITE_MGLABS_SITE_ORIGIN !== 'https://site.example.org') return
  let sent = 0
  await page.route('https://site.example.org/_publish', async (route) => {
    const req = route.request()
    if (req.method() === 'POST') {
      sent++
      expect(req.headers()['if-match']).toBe('empty')
      expect(req.postDataBuffer()?.includes(Buffer.from('July booking'))).toBe(true)
    }
    await route.fulfill({
      json: { version: req.method() === 'POST' ? 'f'.repeat(64) : 'empty' },
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match',
        'Access-Control-Allow-Methods': 'GET, POST'
      }
    })
  })
  const input = site.getByLabel(/Publication key/)
  await input.fill('a'.repeat(42))
  page.once('dialog', (d) => d.dismiss())
  await site.getByText('Review and publish').click()
  await expect(input).toBeEnabled()
  await expect(input).toHaveValue('')
  expect(sent).toBe(0)
  await input.fill('a'.repeat(42))
  page.once('dialog', (d) => d.accept())
  await site.getByText('Review and publish').click()
  await expect(site.getByRole('status')).toContainText('ffffffffff')
  expect(sent).toBe(1)
})
