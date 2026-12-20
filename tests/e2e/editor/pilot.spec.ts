import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Dialog } from '@playwright/test'
import { encode, toUint8Array } from 'js-base64'

import { repoPath } from '@open-pencil/test-support/paths'

import { expect, test } from '#tests/e2e/fixtures'
import { consultation } from '#tests/helpers/consultation'
import { showExternalVideo } from '#tests/helpers/external-video'
import { setupHandoff } from '#tests/helpers/handoff'
import { demoDeck } from '#tests/helpers/slide-demo'
import { slidePhoto } from '#tests/helpers/slide-photo'

const { editor, id, drop, inspect } = setupHandoff()

test('B10 · table scrolls in two directions while the header and checkout button stay put', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('prototype-play').click()
  const image = id('prototype-player').getByRole('img', { name: 'Basket' })
  await expect(image).toBeVisible()
  const rect = await image.boundingBox()
  if (!rect) throw new Error('No basket')
  const sample = (x: number, y: number) =>
    image.evaluate(
      (el, point) => {
        if (!(el instanceof HTMLImageElement) || !el.naturalWidth) return []
        const ctx = document.createElement('canvas').getContext('2d')
        if (!ctx) throw new Error('Canvas unavailable')
        ctx.drawImage(
          el,
          (point.x * el.naturalWidth) / 360,
          (point.y * el.naturalHeight) / 440,
          1,
          1,
          0,
          0,
          1,
          1
        )
        return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
      },
      { x, y }
    )
  await expect.poll(() => sample(100, 130)).toEqual([255, 0, 0])
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height * 0.4)
  await page.mouse.wheel(0, 800)
  await expect.poll(() => sample(100, 130)).toEqual([0, 255, 0])
  await page.mouse.wheel(800, 0)
  await expect.poll(() => sample(100, 130)).toEqual([0, 0, 255])
  expect(await sample(100, 80)).toEqual([17, 17, 17])
  expect(await sample(100, 360)).toEqual([17, 119, 85])
})
test('B11 and B14 · move a note, compare a clean export and a changed screen', async () => {
  const { page } = editor
  await id('mode-inspect').click()
  await inspect('Basket')
  const note = id('note-callout')
  await expect(note).toContainText('Internal note')
  const box = await note.boundingBox()
  if (!box) throw new Error('Missing note')
  await page.mouse.move(box.x + 8, box.y + 8)
  await page.mouse.down()
  await page.mouse.move(2, box.y + 50, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await note.boundingBox())?.x ?? Infinity).toBeLessThan(box.x - 60)
  const moved = await note.boundingBox()
  const canvas = await id('canvas-element').first().boundingBox()
  if (!moved || !canvas) throw new Error('Note disappeared')
  expect(moved.x).toBeGreaterThanOrEqual(canvas.x)
  const [png] = await Promise.all([page.waitForEvent('download'), id('handoff-png').click()])
  await page
    .locator('summary')
    .filter({ hasText: /Compare screenshot|Сверить со/ })
    .click()
  const input = id('screen-upload')
  await input.setInputFiles({
    name: 'basket.png',
    mimeType: 'image/png',
    buffer: await readFile(await png.path())
  })
  const output = input.locator('..').locator('output')
  await expect(output).toHaveText(/ 0\.00% .* 0\.00%$/)
  const url = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 360
    c.height = 440
    const ctx = c.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.fillStyle = '#ff00ff'
    ctx.fillRect(0, 0, c.width, c.height)
    return c.toDataURL()
  })
  await input.setInputFiles({
    name: 'different.png',
    mimeType: 'image/png',
    buffer: Buffer.from(toUint8Array(url.split(',')[1]))
  })
  await expect(output).toContainText('100.00%')
  await expect(id('layer-difference').filter({ hasText: 'Continue' })).toBeVisible()
})
test('B11 · reviewer can overlay two synchronized views and vary opacity', async () => {
  await id('mode-inspect').click()
  await inspect('Basket')
  await id('baseline-author').fill('QA')
  await id('baseline-save').click()
  await id('compare-open').click()
  await id('compare-overlay').check()
  const dialog = id('dev-compare')
  const views = dialog.locator('svg:has(image)')
  await expect(views).toHaveCount(2)
  await expect
    .poll(async () => (await views.first().boundingBox())?.x)
    .toBe((await views.last().boundingBox())?.x)
  await dialog.getByRole('slider').press('Home')
  await expect(views.last().locator('..')).toHaveCSS('opacity', '0')
})
test('B13 · three design components have usable React and Vue imports', async () => {
  await id('mode-inspect').click()
  for (const name of ['Button', 'Card', 'Input']) {
    await inspect(name)
    const panel = editor.page
      .locator('details')
      .filter({
        has: editor.page.locator('summary').filter({ hasText: /Code mapping|Компонент в коде/ })
      })
      .last()
    await panel.locator('summary').first().click()
    await expect(panel.locator('pre')).toContainText('import { ' + name + ' } from "@company/ui"')
    await panel.getByLabel('Vue').check()
    await expect(panel.locator('pre')).toContainText('<template><' + name)
  }
})
test('B15 · recipient can pay and go back with no network or private screen', async ({
  browser
}) => {
  const { page } = editor
  await id('mode-prototype').click()
  await page
    .locator('summary')
    .filter({ hasText: /Share flow|Передать сценарий/ })
    .click()
  page.once('dialog', (d) => d.accept())
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    id('prototype-html').click()
  ])
  const html = await readFile(await download.path(), 'utf8')
  expect(html).not.toContain('Internal note')
  const viewer = await browser.newPage({ offline: true })
  const requests: string[] = []
  viewer.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url())
  })
  await viewer.route('**/*', (route) => route.abort())
  await viewer.setContent(html)
  await expect(viewer.locator('main[data-up="-1"][data-left="-1"] img')).toHaveCount(2)
  const before = await viewer.locator('img:visible').getAttribute('src')
  await viewer.keyboard.press('PageDown')
  expect((await viewer.locator('img:visible').getAttribute('src')) === before).toBe(false)
  await viewer.keyboard.press('PageUp')
  expect((await viewer.locator('img:visible').getAttribute('src')) === before).toBe(true)
  await viewer.getByRole('button', { name: 'Screen 2' }).click()
  await expect(viewer.getByAltText('Screen 2')).toBeVisible()
  await viewer.getByRole('button', { name: 'Back' }).click()
  await expect(viewer.getByAltText('Screen 1')).toBeVisible()
  expect(requests).toEqual([])
  await viewer.close()
})
test('B19 · duplicate a screen, undo, redo and hand off a saved comment', async () => {
  const { keyboard } = editor.page
  const rows = id('layers-item')
  const before = await rows.count()
  await rows.filter({ hasText: 'Basket' }).first().click()
  await keyboard.press('Meta+d')
  await expect(rows).toHaveCount(before + 1)
  await keyboard.press('Meta+z')
  await expect(rows).toHaveCount(before)
  await keyboard.press('Meta+Shift+z')
  await expect(rows).toHaveCount(before + 1)
  await keyboard.press('Meta+r')
  await id('layers-item-input').fill('Checkout mobile')
  await keyboard.press('Enter')
  await id('mode-inspect').click()
  await rows.filter({ hasText: 'Checkout mobile' }).first().click()
  await id('note-comments').click()
  await id('note-comment').fill('Review mobile layout')
  await id('note-post').click()
  await expect(id('note-thread')).toContainText('Review mobile layout')
  await id('canvas-element')
    .first()
    .click({ position: { x: 20, y: 20 } })
  await id('mode-design').click()
  const dialogs = (d: Dialog) => d.accept(d.type() === 'prompt' ? 'Mobile.fig' : undefined)
  editor.page.on('dialog', dialogs)
  const [saved] = await Promise.all([
    editor.page.waitForEvent('download', { timeout: 8000 }),
    keyboard.press('Meta+Shift+s')
  ])
  editor.page.off('dialog', dialogs)
  await drop(await readFile(await saved.path()), 'Reopened.fig')
  await expect(editor.page.getByRole('tab', { name: /Reopened/, selected: true })).toBeVisible()
  await expect(editor.page.getByText('Checkout mobile', { exact: true }).first()).toBeVisible()
  await id('mode-inspect').click()
  await rows.filter({ hasText: 'Checkout mobile' }).first().click()
  await id('note-comments').click()
  await expect(id('note-thread')).toContainText('Review mobile layout')
})
test('B19 · create a shape by keyboard and drag, group a pair and ungroup', async () => {
  const { keyboard, mouse } = editor.page
  const rows = id('layers-item')
  const before = await rows.count()
  await keyboard.press('r')
  await mouse.move(390, 180)
  await mouse.down()
  await mouse.move(490, 230, { steps: 5 })
  await mouse.up()
  await expect(rows.filter({ hasText: /Rectangle/ })).toHaveCount(1)
  await keyboard.press('Meta+d')
  await expect(rows.filter({ hasText: /Rectangle/ })).toHaveCount(2)
  await rows
    .filter({ hasText: /Rectangle/ })
    .first()
    .click()
  await rows
    .filter({ hasText: /Rectangle/ })
    .last()
    .click({ modifiers: ['Shift'] })
  await keyboard.press('Meta+g')
  await expect(rows.filter({ hasText: /Group/ })).toHaveCount(1)
  await keyboard.press('Meta+Shift+g')
  await expect(rows.filter({ hasText: /Group/ })).toHaveCount(0)
  expect(await rows.count()).toBeGreaterThan(before)
})
test('B21 · offline booking changes rooms at three guests and restart resets the count', async ({
  browser
}) => {
  const { page } = editor
  await id('mode-prototype').click()
  await page
    .locator('summary')
    .filter({ hasText: /Share flow|Передать сценарий/ })
    .click()
  page.once('dialog', (d) => d.accept())
  const [file] = await Promise.all([page.waitForEvent('download'), id('prototype-html').click()])
  const viewer = await browser.newPage({ offline: true })
  await viewer.setContent(await readFile(await file.path(), 'utf8'))
  const image = viewer.locator('img:visible')
  const src = () => image.getAttribute('src')
  async function tap(x: number, y: number) {
    const box = await image.boundingBox()
    if (!box) throw new Error('Expected visible frame bounds')
    await viewer.mouse.click(box.x + (x * box.width) / 390, box.y + (y * box.height) / 534)
  }
  const start = await src()
  await tap(160, 460)
  const small = await src()
  expect(small === start).toBe(false)
  await tap(160, 460)
  expect((await src()) === start).toBe(true)
  await tap(310, 250)
  const three = await src()
  expect(three === start).toBe(false)
  await tap(160, 460)
  expect([start, three, small].includes(await src())).toBe(false)
  await tap(160, 460)
  expect((await src()) === three).toBe(true)
  await viewer.getByRole('button', { name: 'Restart' }).click()
  expect((await src()) === start).toBe(true)
  await viewer.close()
})
test('B22 · connect two screens then undo once to restore both original destinations', async () => {
  await id('mode-prototype').click()
  const row = (name: string) => id('layers-item').filter({ hasText: name }).first()
  await row('Basket').click()
  await row('Pay').click({ modifiers: ['Meta'] })
  await id('batch-target').selectOption({ label: 'Private' })
  for (const name of ['Pay', 'Basket']) {
    await row(name).click()
    await expect(id('prototype-target').locator('option:checked')).toContainText('Private')
  }
  await editor.page.keyboard.press('Meta+z')
  await expect(id('prototype-target')).toHaveValue('')
  await row('Pay').click()
  await expect(id('prototype-target')).toHaveValue('back')
})
test('B23 · developer reviews a GitLab revision and replaces two mappings together', async () => {
  const { page } = editor
  await id('mode-inspect').click()
  await inspect('Button')
  await page
    .locator('summary')
    .filter({ hasText: /Code mapping/ })
    .click()
  const library = id('company-library')
  await library.locator('summary').click()
  const components = ['Button', 'Card'].map((layer) => ({
    layer,
    mapping: { version: 1, name: 'New' + layer, from: '@shop/ui', props: { title: '$name' } }
  }))
  await library
    .getByLabel('mglabs.json')
    .fill(JSON.stringify({ version: 1, components: [...components, components[0]] }))
  await library.getByText('Check JSON').click()
  await expect(library.getByRole('alert')).toBeVisible()
  const checksum = createHash('sha256')
    .update(JSON.stringify({ version: 1, components }))
    .digest('hex')
  let corrupt = true
  const hash = 'a'.repeat(40)
  await page.route('https://gitlab.example/**', (route) =>
    route.fulfill({
      json: {
        commit_id: hash,
        content_sha256: corrupt ? '0'.repeat(64) : checksum,
        encoding: 'base64',
        content: encode(JSON.stringify({ version: 1, components }))
      }
    })
  )
  await library.getByLabel('GitLab', { exact: true }).fill('https://gitlab.example/org/design')
  await library.getByLabel('Manifest path').fill('../secret.json')
  await library.getByText('Read from GitLab').click()
  await expect(library.getByRole('alert')).toBeVisible()
  await library.getByLabel('Manifest path').fill('design/mapping.json')
  await library.getByLabel('Expected commit').fill(hash)
  await library.getByText('Read from GitLab').click()
  await expect(library.getByRole('alert')).toBeVisible()
  await expect(library.getByText('Apply mappings')).toHaveCount(0)
  corrupt = false
  await library.getByLabel('Expected commit').fill('b'.repeat(40))
  await library.getByText('Read from GitLab').click()
  await expect(library.getByRole('alert')).toBeVisible()
  await expect(library.getByText('Apply mappings')).toHaveCount(0)
  await library.getByLabel('Expected commit').fill(hash)
  await library.getByRole('checkbox').check()
  const check = page.waitForRequest(
    (request) => request.url().startsWith('https://gitlab.example/') && request.method() === 'GET'
  )
  await page.clock.fastForward(301000)
  const request = await check
  expect(request.headers()['private-token']).toBeUndefined()
  expect(decodeURIComponent(request.url())).toContain('/repository/files/design/mapping.json')
  await expect(library.getByText('Apply mappings')).toBeVisible()
  await library.getByLabel('GitLab token').fill('fake-test-token')
  await expect(library.getByRole('checkbox')).not.toBeChecked()
  await library.getByText('Read from GitLab').click()
  await expect(library).toContainText(hash)
  await expect(library.getByLabel('GitLab token')).toHaveValue('')
  await library.getByText('Apply mappings').click()
  await expect(id('dev-inspect').locator('pre').filter({ hasText: 'NewButton' })).toBeVisible()
  await library.getByText('Restore previous mappings').click()
  await expect(id('dev-inspect').locator('pre').filter({ hasText: '@company/ui' })).toBeVisible()

  await library.getByText('Read from GitLab').click()
  await library.getByText('Apply mappings').click()
  await id('mode-design').click()
  await page.keyboard.press('Meta+z')
  await id('mode-inspect').click()
  for (const name of ['Card', 'Button', 'Input']) {
    await inspect(name)
    const summary = page.locator('summary').filter({ hasText: /Code mapping/ })
    if (!(await summary.locator('..').locator('pre').isVisible())) await summary.click()
    await expect(summary.locator('..').locator('pre')).toContainText(
      'import { ' + name + ' } from "@company/ui"'
    )
  }
})
test('B28 · guest opens room details offline, closes them and continues to confirmation', async ({
  browser
}) => {
  const { page } = editor
  await id('mode-prototype').click()
  await page
    .locator('summary')
    .filter({ hasText: /Share flow/ })
    .click()
  page.once('dialog', (d) => d.accept())
  const [file] = await Promise.all([page.waitForEvent('download'), id('prototype-html').click()])
  const viewer = await browser.newPage({ offline: true })
  await viewer.setContent(await readFile(await file.path(), 'utf8'))
  const start = viewer.getByAltText('Screen 1', { exact: true })
  const bounds = await start.boundingBox()
  if (!bounds) throw new Error('Expected visible frame bounds')
  const tap = (y: number) =>
    viewer.mouse.click(bounds.x + bounds.width / 2, bounds.y + (bounds.height * y) / 530)
  await tap(230)
  await expect(viewer.locator('img:visible')).toHaveCount(2)
  await viewer.getByRole('button', { name: 'Back' }).click()
  await expect(viewer.locator('img:visible')).toHaveCount(1)
  await expect(start).toBeVisible()
  await tap(230)
  await viewer.keyboard.press('Escape')
  await expect(viewer.locator('img:visible')).toHaveCount(1)
  await tap(400)
  await expect(start).toBeHidden()
  await expect(viewer.locator('img:visible')).toHaveCount(1)
  await viewer.close()
})

test('B106 · install a read-only inspector, reuse after reopening Dev Mode and remove it', async () => {
  await id('mode-inspect').click()
  await inspect('Basket')
  const panel = id('inspect-widget')
  await panel.locator('summary').first().click()
  const tools = panel.getByRole('group', { name: 'Extension catalog' })
  await tools.getByRole('button', { name: 'Install Typography' }).click()
  await tools.getByRole('button', { name: 'Use Typography' }).click()
  await expect(panel.getByLabel('JSON', { exact: true })).toHaveValue(/font-family/)
  await id('mode-design').click()
  await id('mode-inspect').click()
  await inspect('Basket')
  await panel.locator('summary').first().click()
  await tools.getByRole('button', { name: 'Remove Typography' }).click()
  await expect(tools.getByRole('button', { name: 'Use Typography' })).toHaveCount(0)
  await expect(panel.getByLabel('JSON', { exact: true })).not.toHaveValue(/font-family/)
})

test('B122a · review an editable workshop and reject broken arrows before sharing the file', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  await id('selection-assistant').locator(':scope > summary').click()
  const panel = id('workshop-planner')
  await panel.locator(':scope > summary').click()
  const input = panel.getByLabel('Board JSON')
  const initial = await input.inputValue()
  const download = panel.getByText('Download board .fig')
  await input.fill(initial.replace('[1,3]', '[1,8]'))
  await expect(download).toBeDisabled()
  await input.fill(initial.replace('Publish', 'Ship today'))
  await panel.getByLabel('Shape for After').selectOption('ENG_DATABASE')
  const [template] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByText('Download board template').click()
  ])
  await input.fill(initial)
  await panel.getByLabel('Open board template').setInputFiles(await template.path())
  await expect(panel.getByLabel('Shape for After')).toHaveValue('ENG_DATABASE')
  await expect(panel.getByText('Ship today', { exact: true })).toBeVisible()
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(file.suggestedFilename()).toBe('workshop.fig')
  await drop(await readFile(await file.path()), 'Workshop.fig')
  await expect(page.getByRole('tab', { name: 'Workshop', selected: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sticky note', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Show UI/ }).click()
  await expect(id('layers-item').filter({ hasText: 'Ship today' }).first()).toBeVisible()
})

test('B97a · a training video advances to Pay at the requested time and separately on completion', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  const panel = id('prototype-media')
  await panel.locator('summary').click()
  await panel.getByLabel('Destination').selectOption({ label: 'Pay' })
  await panel.getByLabel('Cue in seconds', { exact: false }).fill('0.2')
  const buffer = await readFile(repoPath('packages/demos/videos/toolbar.webm'))
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'lesson.webm', mimeType: 'video/webm', buffer })
  await expect(panel.getByText('Remove media')).toBeVisible()
  for (const end of [false, true]) {
    if (end) {
      await panel.getByLabel('Cue in seconds', { exact: false }).fill('0')
      await panel.getByText('Save cue').click()
    }
    await id('prototype-play').click()
    const player = id('prototype-player')
    const movie = player.locator('video')
    await expect
      .poll(() => movie.evaluate((el) => (el as HTMLVideoElement).videoWidth))
      .toBeGreaterThan(0)
    if (end)
      await movie.evaluate((el) => {
        const video = el as HTMLVideoElement
        video.currentTime = video.duration - 0.4
      })
    await movie.evaluate((el) => (el as HTMLVideoElement).play())
    await expect(player.getByRole('img', { name: 'Pay' })).toBeVisible()
    await expect(movie).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
})

test('B117a · a developer applies the inspected motion in a separate offline document with reduced-motion support', async ({
  browser
}) => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  const panel = id('timeline')
  await panel.locator(':scope > summary').click()
  await panel.getByLabel('ms 2').fill('700')
  await panel.getByLabel('To next keyframe').selectOption('custom')
  await panel.getByLabel('X2 1').fill('0.65')
  await panel.getByText('Save track').click()
  await expect(panel.getByText('Remove track')).toBeVisible()
  await id('mode-inspect').click()
  await inspect('Basket')
  const summary = page.locator('summary').filter({ hasText: /^Motion$/ })
  await summary.click()
  const css = await summary.locator('..').getByLabel('CSS', { exact: true }).inputValue()
  expect(css).toContain('0.65')
  const name = css.match(/@keyframes (motion_\w+)/)?.[1]
  expect(name).toBeTruthy()
  const app = await browser.newPage({ offline: true })
  try {
    await app.emulateMedia({ reducedMotion: 'no-preference' })
    await app.setContent('<div>Purchase</div>')
    await app.addStyleTag({ content: css })
    const button = app.getByText('Purchase')
    await button.evaluate((el, cls) => el.setAttribute('class', String(cls)), name)
    await expect(button).toHaveCSS('animation-duration', '0.7s')
    await app.emulateMedia({ reducedMotion: 'reduce' })
    await expect(button).toHaveCSS('animation-name', 'none')
  } finally {
    await app.close()
  }
})

test('B101 · before travelling a speaker saves a deck, disconnects and presents both slides without private notes', async ({
  browser
}) => {
  const { editableDeck } = await import('@/app/editor/handoff/outline')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  await initCodec()
  const bytes = await editableDeck(
    ['First', 'Second'].map((after) => ({ before: after, after, id: after })),
    { notes: ['Do not share', 'Internal only'], entrance: 'SLIDE_FROM_RIGHT', seconds: 2 }
  )
  const { page } = editor
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await drop(bytes, 'Sales.fig')
  const deck = id('deck')
  await deck.getByText('Present slides').click()
  const audience = id('audience')
  await expect(audience.locator('img')).toBeVisible()
  await audience.getByText('Next').click()
  await expect
    .poll(() =>
      audience.locator('img').evaluate((el) => el.getAnimations()[0]?.effect?.getTiming().duration)
    )
    .toBe(2000)
  await audience.getByText('End show').click()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    deck.getByText('Download offline slides without notes').click()
  ])
  const html = await readFile(await file.path(), 'utf8')
  expect(html).not.toContain('Do not share')
  expect(html).not.toContain('Internal only')
  const offline = await browser.newPage({ offline: true })
  try {
    await offline.setContent(html)
    await expect(offline.locator('output')).toHaveText('1 / 2')
    await offline.keyboard.press('ArrowRight')
    await expect(offline.locator('output')).toHaveText('2 / 2')
    await expect
      .poll(() =>
        offline.locator('img:visible').evaluate((n) => (n as HTMLImageElement).naturalWidth)
      )
      .toBeGreaterThan(0)
    await offline.getByRole('button', { name: 'Previous' }).click()
    await expect(offline.locator('output')).toHaveText('1 / 2')
  } finally {
    await offline.close()
  }
})

test('B114 · a speaker demonstrates a linked checkout and returns to the same slide before going forward', async () => {
  await drop(await demoDeck(), 'Demo.fig')
  const deck = id('deck')
  await deck.getByText('Speaker notes', { exact: true }).click()
  await deck.getByLabel('Linked flow').selectOption({ label: 'Checkout' })
  await deck.getByText('Present slides').click()
  const audience = id('audience')
  await audience.getByText('Run demo').click()
  const player = id('prototype-player')
  await expect(player.locator('header strong')).toHaveText('Customer')
  await player.locator('img:visible').first().click()
  await expect(player.locator('header strong')).toHaveText('Receipt')
  await player.getByRole('button', { name: /Close/ }).click()
  await expect(audience.getByText('1 / 2')).toBeVisible()
  await audience.getByText('Next').click()
  await expect(audience.getByText('2 / 2')).toBeVisible()
  await expect(audience.getByText('Run demo')).toHaveCount(0)
})

test('B107 · a presenter opts into one external video, pauses it and returns to slides offline', async () => {
  await showExternalVideo({ editor, id, drop })
})

test('B109 · a presenter removes the colour on only one copy of a photo in exported slide PNGs', async () => {
  await slidePhoto({ editor, id, drop })
})

test('B039 · correct a booking date and confirm once', () => consultation(editor.page))
