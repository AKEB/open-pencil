import { readFile } from 'node:fs/promises'

import type { Dialog } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { checkCue } from '#tests/helpers/audio-cue'
import { setupHandoff } from '#tests/helpers/handoff'
import { reviewSpeakerNotes } from '#tests/helpers/speaker-notes'
import { tryProperties } from '#tests/helpers/try-properties'

const { editor, id, drop, inspect } = setupHandoff()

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
  await id('mode-inspect').click()
  await inspect('Button')
  const summary = editor.page.locator('summary').filter({ hasText: /Code mapping/ })
  await summary.click()
  const panel = summary.locator('..')
  const json = panel.getByLabel('JSON', { exact: true })
  const mapping = {
    version: 1,
    from: '@company/ui',
    name: 'Cart',
    props: {
      loading: { source: '$name', type: 'boolean', options: { Button: 'false', Pending: 'true' } },
      quantity: { source: '$name', type: 'number', options: { Button: '4', Pending: '8' } }
    }
  }
  await json.fill(JSON.stringify(mapping))
  await expect(panel.locator('pre')).toContainText('loading={false} quantity={4}')
  await panel.getByLabel('Vue').check()
  await expect(panel.locator('pre')).toContainText(":loading='false' :quantity='4'")
  await tryProperties(panel)
  await expect(json).toHaveValue(JSON.stringify(mapping))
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
  if (!rect) throw new Error('Expected visible frame bounds')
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

test('B97 · attach a silent sound and play it again after closing the presentation', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  const panel = id('prototype-media')
  await panel.locator('summary').click()
  const wav = soundSample()
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'cue.wav', mimeType: 'audio/wav', buffer: wav })
  await expect(panel.getByText('Remove media')).toBeVisible()
  for (let i = 0; i < 2; i++) {
    await id('prototype-play').click()
    const video = id('prototype-player').locator('video')
    await video.evaluate((el) => (el as HTMLVideoElement).play())
    await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).ended)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(video).toHaveCount(0)
  }
  await page
    .locator('summary')
    .filter({ hasText: /Share flow/ })
    .click()
  const exportHTML = async () => {
    page.once('dialog', (d) => d.accept())
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      id('prototype-html').click()
    ])
    return readFile(await download.path(), 'utf8')
  }
  expect(await exportHTML()).not.toContain('data:audio/wav;base64,')
  await id('offline-media').check()
  const html = await exportHTML()
  const viewer = await page.context().newPage()
  try {
    await viewer.route('**/*', (route) => route.abort())
    await viewer.setContent(html)
    const movie = viewer.locator('video:visible').first()
    await movie.evaluate((el) => (el as HTMLVideoElement).play())
    await expect.poll(() => movie.evaluate((el) => (el as HTMLVideoElement).ended)).toBe(true)
    await viewer.getByRole('button', { name: 'Restart' }).click()
    await expect.poll(() => movie.evaluate((el) => (el as HTMLVideoElement).currentTime)).toBe(0)
  } finally {
    await viewer.close()
  }
})

test('B117 · edit a keyframe, preview and export an animation', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  const basket = id('layers-item').filter({ hasText: 'Basket' }).first()
  await basket.click()
  const panel = id('timeline')
  await panel.locator(':scope > summary').click()
  await panel.getByLabel('ms 2').fill('700')
  await panel.getByLabel('To next keyframe').selectOption('custom')
  await panel.getByLabel('X2 1').fill('0.65')
  await panel.getByText('Save track').click()
  await expect(panel.getByText('Remove track')).toBeVisible()
  await panel.getByText('Preview', { exact: true }).click()
  await expect(panel.locator('img')).toBeVisible()
  const download = page.waitForEvent('download')
  await panel.getByText('SVG', { exact: true }).click()
  const svg = await download
  expect(svg.suggestedFilename()).toBe('motion.svg')
  expect(await readFile(await svg.path(), 'utf8')).toContain('keySplines="0.25 0.1 0.65 1"')
})

test('B123 · try an order before inserting it as editable layers', async () => {
  await id('mode-prototype').click()
  const panel = id('order-form')
  await panel.locator(':scope > summary').click()
  await panel.getByLabel('Title', { exact: true }).fill('Holiday order')
  await panel.getByLabel('Item', { exact: true }).fill('Shoes')
  await panel.getByLabel('Quantity', { exact: true }).fill('2')
  await panel.getByRole('button', { name: 'Order now' }).click()
  await expect(panel.getByText('Validated locally')).toBeVisible()
  const saved = panel.getByTestId('saved-templates').first()
  await saved.locator('summary').click()
  await saved.getByLabel('Template name').fill('Winter')
  await saved.getByText('Save copy').click()
  await panel.getByLabel('Title', { exact: true }).fill('Another order')
  await saved.getByText('Winter', { exact: true }).click()
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Holiday order')
  await saved.getByLabel('Delete Winter').click()
  await expect(saved.getByText('Winter', { exact: true })).toHaveCount(0)
  await panel.getByText('Insert as layers').click()
  await expect(id('layers-item').filter({ hasText: 'Holiday order' }).first()).toBeVisible()
  if (!(await panel.getByTestId('insert-checkout').isVisible()))
    await panel.locator('summary').click()
  await panel.getByLabel('Review and confirm before submitting').check()
  await panel.getByLabel('Item', { exact: true }).fill('Shoes')
  await panel.getByLabel('Quantity', { exact: true }).fill('2')
  await panel.getByRole('button', { name: 'Order now' }).click()
  await expect(panel.getByText('Order accepted', { exact: true })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(panel.locator('output')).toHaveText('Order accepted')
  await panel.getByTestId('insert-checkout').click()
  await expect(id('layers-item').filter({ hasText: 'Review order' }).first()).toBeVisible()
})

test('B118 · play the downloaded animation in a fresh media element', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  const panel = id('timeline')
  await panel.locator(':scope > summary').click()
  const codecs = await page.evaluate(() =>
    ['webm', 'mp4'].filter((f) => globalThis.MediaRecorder?.isTypeSupported('video/' + f))
  )
  expect(codecs.length, 'at least one playable video format').toBeGreaterThan(0)
  for (const option of ['gif', 'webm', 'mp4', 'ultra']) {
    const ultra = option === 'ultra'
    const format = ultra ? codecs[0] : option
    if (ultra) {
      await panel.getByLabel('Video size').selectOption('2160')
      await panel.getByLabel('Target video fps').selectOption('60')
    }
    if (
      format !== 'gif' &&
      !(await page.evaluate((f) => globalThis.MediaRecorder?.isTypeSupported('video/' + f), format))
    ) {
      test.info().annotations.push({ type: 'codec unavailable', description: format })
      continue
    }
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: ultra ? 25000 : 10000 }),
      panel.getByText(format.toUpperCase(), { exact: true }).click()
    ])
    const bytes = await readFile(await download.path())
    expect(bytes.length).toBeGreaterThan(256)
    const valid = await page.evaluate(
      async ({ format, frames, ultra }) => {
        const data = new Uint8Array(frames)
        const url = URL.createObjectURL(
          new Blob([data], { type: format === 'gif' ? 'image/gif' : 'video/' + format })
        )
        try {
          if (format === 'gif') {
            const img = new Image()
            img.src = url
            await img.decode()
            return img.naturalWidth > 1
          }
          const video = document.createElement('video')
          video.muted = true
          video.playsInline = true
          video.src = url
          const ended = new Promise<boolean>((resolve, reject) => {
            video.onended = () => {
              const long = Math.max(video.videoWidth, video.videoHeight)
              const short = Math.min(video.videoWidth, video.videoHeight)
              if (ultra && (video.currentTime < 0.35 || !(short === 2160 || long === 3840))) {
                reject(
                  new Error('Recorded ' + long + ' × ' + short + ' for ' + video.currentTime + ' s')
                )
                return
              }
              resolve(
                short > 1 &&
                  video.currentTime >= 0.35 &&
                  (!ultra || (long <= 3840 && short <= 2160 && (short === 2160 || long === 3840)))
              )
            }
            video.onerror = () => reject(new Error('Cannot decode ' + format))
          })
          await video.play()
          return await ended
        } finally {
          URL.revokeObjectURL(url)
        }
      },
      { format, frames: Array.from(bytes), ultra }
    )
    expect(valid, option).toBe(true)
  }
})

test('B113 · a developer reopens the accepted requirement with its ticket and can read the list', async () => {
  await id('mode-inspect').click()
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  const panel = id('requirements')
  await panel.locator('summary').first().click()
  await panel.getByLabel('Issue', { exact: true }).fill('SHOP-7')
  await panel.getByLabel('Requirements', { exact: true }).fill('# Payment\n- Show a receipt')
  await panel.getByText('Accept for current layer').click()
  await expect(panel.getByRole('heading', { name: 'Payment' })).toBeVisible()
  await panel.locator('summary').first().click()
  await panel.locator('summary').first().click()
  await expect(panel.getByLabel('Issue', { exact: true })).toHaveValue('SHOP-7')
  await expect(panel.getByText('• Show a receipt')).toBeVisible()
  await panel.getByRole('button', { name: 'Insert accepted version on canvas' }).click()
  await panel.getByRole('button', { name: 'Go to source layer' }).click()
  await expect(panel.getByLabel('Issue', { exact: true })).toHaveValue('SHOP-7')
})

test('B122 · convert a headline into an editable presentation without rewriting the original layer', async () => {
  const { page } = editor
  await page.keyboard.press('t')
  await page.mouse.click(390, 180)
  await expect(page.locator('textarea[aria-hidden="true"]').first()).toBeFocused()
  await page.keyboard.insertText('Delivery address')
  await page.keyboard.press('Escape')
  const title = id('layers-item')
    .filter({ hasText: /Delivery address|^Text$/ })
    .first()
  await title.click()
  await id('mode-prototype').click()
  const panel = id('selection-assistant')
  await panel.locator(':scope > summary').click()
  await panel.getByLabel('Task', { exact: true }).selectOption('slides')
  await panel.getByText('Read selection', { exact: false }).click()
  await panel.getByLabel('Delivery address', { exact: true }).fill('Delivery timeline')
  await panel.getByLabel('Speaker notes, .fig only').fill('Private briefing')
  await panel.getByText('Brand theme from JSON').click()
  const theme = panel.getByLabel('Brand theme', { exact: true })
  const colors = { background: '#102030', foreground: '#ffffff', accent: '#ffddaa', font: 'Arial' }
  await theme.fill(JSON.stringify({ ...colors, accent: colors.background }))
  await expect(panel.getByText('Download .fig with', { exact: false })).toBeDisabled()
  await theme.fill(JSON.stringify(colors))
  await expect(panel.getByText('Arial', { exact: true })).toBeVisible()
  const [editable] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByText('Download .fig with notes').click()
  ])
  expect(editable.suggestedFilename()).toBe('outline.fig')
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByText('Download PPTX').click()
  ])
  expect(saved.suggestedFilename()).toBe('outline.pptx')
  await expect(title).toBeVisible()
  await drop(await readFile(await editable.path()), 'Talk.fig')
  const deck = id('deck')
  await deck.getByText('Speaker notes', { exact: true }).click()
  const notes = deck.getByLabel('Shared notes')
  await expect(notes).toHaveValue('Private briefing')
  await reviewSpeakerNotes(editor.page, deck, notes)
  await deck.getByText('Present slides').click()
  const audience = id('audience')
  await expect(audience.locator('img')).toBeVisible()
  await expect(audience).not.toContainText('private')
  await audience.getByText('End show').click()
  await expect(notes).toHaveValue('Other private note\nNew private note')
})

test('B82 · the designer limits the basket to vertical scrolling and undoes that change', async ({
  page
}) => {
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  await id('mode-prototype').click()
  const axis = id('prototype-scroll')
  const previous = await axis.inputValue()
  await axis.selectOption('VERTICAL')
  await expect(axis).toHaveValue('VERTICAL')
  await axis.blur()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(axis).toHaveValue(previous)
})

test('B119 · include the selected sound only in the requested movie', async () => {
  const { page } = editor
  await id('mode-prototype').click()
  await id('layers-item').filter({ hasText: 'Basket' }).first().click()
  const panel = id('timeline')
  await panel.locator(':scope > summary').click()
  const wav = soundSample()
  for (let i = 0; i < 4000; i++)
    wav.writeInt16LE(Math.round(16000 * Math.sin((i * Math.PI) / 10)), 44 + 2 * i)
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'cue.wav', mimeType: 'audio/wav', buffer: wav })
  await panel.getByLabel('Audio start (ms)').fill('80')
  await panel.getByLabel('Trim start (ms)').fill('120')
  await panel.getByLabel('Clip length', { exact: false }).fill('180')
  await panel.getByText('Share audio in document', { exact: false }).click()
  await panel.getByText('Remove audio').click()
  await panel.getByText('Load document audio').click()
  await expect(panel.getByLabel('Audio start (ms)')).toHaveValue('80')
  await expect(panel.getByLabel('Trim start (ms)')).toHaveValue('120')
  await expect(panel.getByLabel('Clip length', { exact: false })).toHaveValue('180')
  const format = await page.evaluate(() =>
    MediaRecorder.isTypeSupported('video/webm') ? 'WEBM' : 'MP4'
  )
  for (const withAudio of [true, false]) {
    if (!withAudio) {
      await panel.getByText('Delete document audio').click()
      await expect(panel.getByText('Load document audio')).toHaveCount(0)
    }
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      panel.getByText(format, { exact: true }).click()
    ])
    const bytes = await readFile(await file.path())
    await checkCue(page, bytes, withAudio)
  }
})

test('B116 · create an editable marketing copy, then undo without removing the source', async () => {
  const { page } = editor
  await id('mode-inspect').click()
  await inspect('Basket')
  const baskets = id('layers-item').filter({ hasText: 'Basket' })
  const count = await baskets.count()
  await page.locator('summary').filter({ hasText: 'Campaign assets' }).click()
  await page.getByRole('button', { name: 'Create copy and open in Design' }).click()
  await expect(baskets).toHaveCount(count + 1)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(baskets).toHaveCount(count)
})

test('B113a · review an external ticket before accepting, keep the private fields out and change task order', async () => {
  await id('mode-inspect').click()
  await inspect('Basket')
  const panel = id('requirements')
  await panel.locator('summary').first().click()
  const draft = panel.getByLabel('Requirements', { exact: true })
  await draft.fill('Local context')
  const file = panel.getByLabel('Import requirements')
  await file.setInputFiles({
    name: 'issue.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        key: 'SHOP-12',
        fields: {
          summary: 'Checkout',
          description: '- [ ] Receipt',
          assignee: { emailAddress: 'private@example.invalid' }
        }
      })
    )
  })
  await expect(panel.getByText('Use as draft')).toBeVisible()
  await expect(draft).toHaveValue('Local context')
  await expect(panel).not.toContainText('private@example.invalid')
  await panel.getByText('Use as draft').click()
  await expect(draft).toHaveValue('# Checkout\n- [ ] Receipt')
  await panel.getByText('Edit blocks').click()
  await panel.getByLabel('Done 2').check()
  await panel.getByLabel('Move up 2').click()
  await panel.getByText('Accept for current layer').click()
  await expect(panel.getByRole('heading', { name: 'Checkout' })).toBeVisible()
  await panel.locator('summary').first().click()
  await panel.locator('summary').first().click()
  await expect(draft).toHaveValue('- [x] Receipt\n# Checkout')
  await expect(panel.getByLabel('Issue', { exact: true })).toHaveValue('SHOP-12')
})
