import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Page, Dialog } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { testPath } from '#tests/helpers/paths'

let currentPage: Page
const editor = {
  get page() {
    return currentPage
  }
}
const id = (key: string) => editor.page.getByTestId(key)
test.beforeEach(async ({ page }) => {
  currentPage = page
  if (test.info().title.startsWith('B23')) await page.clock.install()
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await editor.page.evaluate(() => {
    window.showSaveFilePicker = undefined
  })
  const offers = test.info().title.startsWith('B75')
  const tour = test.info().title.startsWith('B37')
  const rooms = test.info().title.startsWith('B28') || test.info().title.endsWith('in rooms')
  const booking = test.info().title.startsWith('B21')
  await drop(
    await readFile(
      testPath(
        'fixtures',
        offers
          ? 'handoff/offers.fig'
          : tour
            ? 'handoff/tour.fig'
            : rooms
              ? 'handoff/rooms.fig'
              : booking
                ? 'handoff/booking.fig'
                : 'handoff/pilot.fig'
      )
    )
  )
  await expect(
    editor.page
      .getByText(
        offers
          ? 'Offers'
          : tour
            ? 'Tour 45'
            : rooms
              ? 'Выбор переговорной'
              : booking
                ? 'Участники'
                : 'Basket',
        { exact: true }
      )
      .first()
  ).toBeVisible()
})
async function drop(bytes: Uint8Array, name = 'Shop.fig') {
  await id('canvas-element')
    .first()
    .evaluate(
      (el, { bytes, name }) => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([new Uint8Array(bytes)], name))
        for (const name of ['dragover', 'drop'])
          el.dispatchEvent(
            new DragEvent(name, {
              bubbles: true,
              cancelable: true,
              clientX: 500,
              clientY: 300,
              dataTransfer
            })
          )
      },
      { bytes: Array.from(bytes), name }
    )
}
async function inspect(name: string) {
  await id('dev-inspect')
    .getByRole('button', { name: new RegExp(name) })
    .first()
    .click()
}
test('B10 · table scrolls in two directions while the header and checkout button stay put', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('prototype-play').click()
  const image = id('prototype-player').getByRole('img', { name: 'Basket' })
  await expect(image).toBeVisible()
  const rect = await image.boundingBox()
  if (!rect) throw Error('No basket')
  const sample = (x: number, y: number) =>
    image.evaluate(
      (el, point) => {
        if (!(el instanceof HTMLImageElement) || !el.naturalWidth) return []
        const ctx = document.createElement('canvas').getContext('2d')!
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
  if (!box) throw Error('Missing note')
  await page.mouse.move(box.x + 8, box.y + 8)
  await page.mouse.down()
  await page.mouse.move(2, box.y + 50, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await note.boundingBox())?.x ?? Infinity).toBeLessThan(box.x - 60)
  const moved = await note.boundingBox()
  const canvas = await id('canvas-element').first().boundingBox()
  if (!moved || !canvas) throw Error('Note disappeared')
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
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#ff00ff'
    ctx.fillRect(0, 0, c.width, c.height)
    return c.toDataURL()
  })
  await input.setInputFiles({
    name: 'different.png',
    mimeType: 'image/png',
    buffer: Buffer.from(url.split(',')[1], 'base64')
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
    if (!box) throw Error()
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
        content: Buffer.from(JSON.stringify({ version: 1, components })).toString('base64')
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
  if (!bounds) throw Error()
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
test('B29 · write a title, wrap in Auto Layout, undo and reopen the layout', async () => {
  const { keyboard, mouse } = editor.page
  await keyboard.press('t')
  await mouse.click(390, 180)
  await expect(editor.page.locator('textarea[aria-hidden="true"]').first()).toBeFocused()
  await keyboard.insertText('Delivery address')
  await keyboard.press('Escape')
  const title = id('layers-item')
    .filter({ hasText: /Delivery address|^Text$/ })
    .first()
  await expect(title).toBeVisible()
  await title.click()
  await keyboard.press('Shift+a')
  const vertical = editor.page.getByRole('button', { name: 'Vertical layout' })
  await expect(vertical).toBeVisible()
  await keyboard.press('Meta+z')
  await expect(vertical).toBeHidden()
  await title.click()
  await keyboard.press('Shift+a')
  await vertical.click()
  await keyboard.press('Meta+r')
  await id('layers-item-input').fill('Shipping details')
  await keyboard.press('Enter')
  const dialogs = (d: Dialog) => d.accept(d.type() === 'prompt' ? 'Form.fig' : undefined)
  editor.page.on('dialog', dialogs)
  const [file] = await Promise.all([
    editor.page.waitForEvent('download'),
    keyboard.press('Meta+Shift+s')
  ])
  editor.page.off('dialog', dialogs)
  await drop(await readFile(await file.path()), 'Receipt.fig')
  await expect(editor.page.getByRole('tab', { name: /Receipt/, selected: true })).toBeVisible()
  await id('layers-item').filter({ hasText: 'Shipping details' }).first().click()
  await expect(vertical).toBeVisible()
  await id('mode-inspect').click()
  const native = id('native-code')
  await native.locator('summary').click()
  await expect(native.locator('pre')).toContainText('Delivery address')
})

test('B32 · developer switches platforms and sees the selected component dimensions', async () => {
  await id('mode-inspect').click()
  await inspect('Button')
  const panel = id('native-code')
  await panel.locator('summary').click()
  await expect(panel.locator('pre')).toContainText('width: 220, height: 50')
  await panel.getByLabel('Platform').selectOption('Compose')
  await expect(panel.locator('pre')).toContainText('220.dp, 50.dp')
  await expect(panel.locator('pre')).toContainText('Color(0xFF999999)')
  await expect(panel.locator('pre')).not.toContainText('@company')
  await panel.getByLabel('Platform').selectOption('Flutter')
  await expect(panel.locator('pre')).toContainText('width: 220, height: 50')
  await expect(panel.locator('pre')).toContainText('Color(0xFF999999)')
})
test('B30 · designer maps Button variant values to typed React and Vue parameters', async () => {
  const { page } = editor
  await id('mode-inspect').click()
  await inspect('Button')
  const summary = page.locator('summary').filter({ hasText: /Code mapping/ })
  await summary.click()
  const panel = summary.locator('..')
  const json = panel.getByLabel('JSON', { exact: true })
  const mapping = {
    version: 1,
    from: '@company/ui',
    name: 'Cart',
    props: {
      loading: { source: '$name', type: 'boolean', options: { Button: 'false' } },
      quantity: { source: '$name', type: 'number', options: { Button: '4' } }
    }
  }
  await json.fill(JSON.stringify(mapping))
  await expect(panel.locator('pre')).toContainText('loading={false} quantity={4}')
  await panel.getByLabel('Vue').check()
  await expect(panel.locator('pre')).toContainText(":loading='false' :quantity='4'")
  mapping.props.quantity.options.Button = '4+1'
  await json.fill(JSON.stringify(mapping))
  await expect(panel.getByText('Map component', { exact: true })).toBeDisabled()
})

test('B37 · a guest completes 45 offline steps, goes back and restarts', async ({ browser }) => {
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
  const button = viewer.getByRole('button', { name: 'Screen 2', exact: true })
  await button.click({ timeout: 5000 })
  await expect(viewer.getByAltText('Screen 1', { exact: true })).toBeVisible()
  const rect = await button.boundingBox()
  if (!rect) throw Error()
  await viewer.mouse.move(rect.x + 25, rect.y + 40)
  await viewer.mouse.down()
  await viewer.mouse.move(rect.x + 35, rect.y + 40)
  await viewer.mouse.up()
  await expect(viewer.getByAltText('Screen 1', { exact: true })).toBeVisible()
  await viewer.mouse.move(rect.x + 25, rect.y + 40)
  await viewer.mouse.down()
  await viewer.mouse.move(rect.x + 85, rect.y + 40, { steps: 5 })
  const during = await button.boundingBox()
  expect(during?.x).toBeGreaterThan(rect.x + 40)
  await viewer.mouse.up()
  for (let i = 3; i <= 45; i++)
    await viewer.getByRole('button', { name: 'Screen ' + i, exact: true }).click({ timeout: 3500 })
  await expect(viewer.getByAltText('Screen 45')).toBeVisible()
  await viewer.getByRole('button', { name: 'Back' }).click()
  await expect(viewer.getByAltText('Screen 44')).toBeVisible()
  await viewer.getByRole('button', { name: 'Restart' }).click()
  await expect(viewer.getByAltText('Screen 1', { exact: true })).toBeVisible()
  await viewer.close()
})

for (const [fixture, frame] of [
  ['pilot', 'Basket'],
  ['rooms', 'Выбор переговорной']
] as const) {
  test('B73 · designer hands a renamed screen to development in ' + fixture, async ({ page }) => {
    const name = 'Review ' + fixture
    const rows = id('layers-item')
    await rows.filter({ hasText: frame }).first().click()
    await page.keyboard.press('Meta+r')
    await id('layers-item-input').fill(name)
    await page.keyboard.press('Enter')
    await expect(rows.filter({ hasText: name })).toHaveCount(1)
    await page.keyboard.press('Meta+z')
    await expect(rows.filter({ hasText: name })).toHaveCount(0)
    await page.keyboard.press('Meta+Shift+z')
    await expect(rows.filter({ hasText: name })).toHaveCount(1)
    const accept = (dialog: Dialog) =>
      dialog.accept(dialog.type() === 'prompt' ? 'Review.fig' : undefined)
    page.on('dialog', accept)
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.keyboard.press('Meta+Shift+s')
    ])
    page.off('dialog', accept)
    await drop(await readFile(await file.path()), 'Review.fig')
    await expect(page.getByRole('tab', { name: /Review/, selected: true })).toBeVisible()
    await id('mode-inspect').click()
    await rows.filter({ hasText: name }).first().click()
    await expect(id('handoff-css')).toBeEnabled()
    const [image] = await Promise.all([page.waitForEvent('download'), id('handoff-png').click()])
    expect((await readFile(await image.path())).subarray(0, 8).toString('hex')).toBe(
      '89504e470d0a1a0a'
    )
  })
}

test('B75 · shopper scrolls horizontally, uses A to confirm and sees a timed receipt even offline', async ({
  page,
  browser
}) => {
  await id('mode-prototype').click()
  await id('layers-item').filter({ hasText: 'Offers' }).first().click()
  await expect(id('prototype-secondary')).toHaveCount(1)
  await page
    .locator('summary')
    .filter({ hasText: /Share flow/ })
    .click()
  page.once('dialog', (d) => d.accept())
  const [file] = await Promise.all([page.waitForEvent('download'), id('prototype-html').click()])
  const viewer = await browser.newPage({ offline: true })
  try {
    await viewer.setContent(await readFile(await file.path(), 'utf8'))
    const first = viewer.getByAltText('Screen 1', { exact: true })
    await expect(first).toBeVisible()
    await viewer.keyboard.press('ArrowRight')
    await expect(first).toBeHidden()
    await viewer.keyboard.press('ArrowLeft')
    await expect(first).toBeVisible()
    await viewer.keyboard.press('a')
    await expect(first).toBeHidden()
    const confirmation = await viewer.locator('main:visible img').getAttribute('src')
    await expect(viewer.locator('main:visible img')).not.toHaveAttribute('src', confirmation ?? '')
    await viewer.getByRole('button', { name: 'Restart' }).click()
    await expect(first).toBeVisible()
  } finally {
    await viewer.close()
  }
})
