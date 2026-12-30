import { readFile } from 'node:fs/promises'

import type { Page, Locator } from '@playwright/test'

import { offlineHTML } from '@/app/editor/handoff/offline'
import { timing } from '@/app/editor/handoff/transition'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()
test('typing a name must not fire shortcuts, survive restart, or become part of a shared file', async ({
  browser
}) => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('Editor missing')
    const pageId = s.state.currentPageId
    const frame = s.graph.createNode('FRAME', pageId, {
      name: 'Order',
      width: 320,
      height: 440,
      prototypeStart: 'Delivery'
    })
    const next = s.graph.createNode('FRAME', pageId, {
      name: 'Next',
      x: 400,
      width: 320,
      height: 440
    })
    const box = s.graph.createNode('RECTANGLE', frame.id, { x: 10, y: 40, width: 270, height: 40 })
    s.graph.updateNode(frame.id, {
      prototypeRules: [
        { trigger: 'ON_KEY_DOWN', key: 65, actions: [{ kind: 'NAVIGATE', target: next.id }] }
      ]
    })
    s.select([box.id])
  })
  await page.getByTestId('mode-prototype').click()
  const input = page.getByTestId('prototype-input')
  await input.check()
  await page.getByTestId('prototype-play').click()
  const player = page.getByTestId('prototype-player')
  const field = player.getByRole('textbox', { name: 'Demo 1' })
  await field.click()
  await page.keyboard.type('Ada')
  await expect(field).toHaveValue('Ada')
  await player.getByRole('button', { name: /Restart/ }).click()
  await expect(field).toHaveValue('')
  await player.getByRole('button', { name: /Close/ }).click()
  await page
    .locator('summary')
    .filter({ hasText: /Share flow/ })
    .click()
  page.once('dialog', (d) => d.accept())
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('prototype-html').click()
  ])
  const html = await readFile(await download.path(), 'utf8')
  expect(html).not.toContain('value="Ada"')
  const viewer = await browser.newPage({ offline: true })
  try {
    await viewer.setContent(html)
    const name = viewer.getByRole('textbox', { name: 'Demo 1' })
    await name.click()
    await viewer.keyboard.type('Ada')
    await expect(name).toHaveValue('Ada')
    await viewer.getByRole('button', { name: 'Restart' }).click()
    await expect(name).toHaveValue('')
    await viewer.keyboard.press('a')
    await expect(name).toBeHidden()
  } finally {
    await viewer.close()
  }
})

test('checkout carries a name across steps, keeps the other field separate and clears both on restart', async ({
  browser
}) => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('Editor missing')
    const id = s.state.currentPageId
    const first = s.graph.createNode('FRAME', id, {
      name: 'Buyer',
      width: 320,
      height: 420,
      prototypeStart: 'Checkout'
    })
    const next = s.graph.createNode('FRAME', id, {
      name: 'Confirm',
      x: 400,
      width: 320,
      height: 420
    })
    const box = s.graph.createNode('RECTANGLE', first.id, { x: 10, y: 30, width: 260, height: 32 })
    for (const [i, slot] of ['plain/7', 'plain/8'].entries())
      s.graph.createNode('RECTANGLE', next.id, {
        x: 10,
        y: 80 + i * 70,
        width: 260,
        height: 32,
        pluginData: [{ pluginId: 'mglabs-handoff', key: 'input', value: slot }]
      })
    s.graph.updateNode(first.id, {
      prototypeRules: [
        { trigger: 'ON_KEY_DOWN', key: 65, actions: [{ kind: 'NAVIGATE', target: next.id }] }
      ]
    })
    s.select([box.id])
  })
  await page.getByTestId('mode-prototype').click()
  await page.getByTestId('prototype-input').check()
  await page.getByTestId('prototype-slot').selectOption('7')
  await page.getByTestId('prototype-flow').filter({ hasText: 'Checkout' }).click()
  await page.getByTestId('prototype-play').click()
  const player = page.getByTestId('prototype-player')
  const check = async (root: Page | Locator) => {
    const name = root.getByRole('textbox', { name: 'Demo 1' })
    await name.fill('Ada')
    await name.press('Escape')
    await name.page().keyboard.press('a')
    const other = root.getByRole('textbox', { name: 'Demo 2' })
    await expect(other).toBeVisible()
    await expect(name).toHaveValue('Ada')
    await expect(other).toHaveValue('')
    await other.fill('Paris')
    await root.getByRole('button', { name: /Restart/ }).click()
    await expect(name).toHaveValue('')
  }
  await check(player)
  await player.getByRole('button', { name: /Close/ }).click()
  await page
    .locator('summary')
    .filter({ hasText: /Share flow/ })
    .click()
  page.once('dialog', (d) => d.accept())
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('prototype-html').click()
  ])
  const html = await readFile(await file.path(), 'utf8')
  expect(html).not.toContain('Paris')
  const viewer = await browser.newPage({ offline: true })
  try {
    await viewer.setContent(html)
    await check(viewer)
  } finally {
    await viewer.close()
  }
})

test('a seller filters a pasted price list, restarts and shares it only by explicit choice', async ({
  browser
}) => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('Editor missing')
    const frame = s.graph.createNode('FRAME', s.state.currentPageId, {
      name: 'Products',
      x: 1800,
      width: 380,
      height: 500,
      prototypeStart: 'Catalogue'
    })
    const box = s.graph.createNode('RECTANGLE', frame.id, {
      name: 'Internal margin',
      x: 20,
      y: 50,
      width: 340,
      height: 300
    })
    for (const slot of [5, 6])
      s.graph.createNode('RECTANGLE', frame.id, {
        x: 20,
        y: 360 + (slot - 5) * 45,
        width: 200,
        height: 40,
        pluginData: [{ pluginId: 'mglabs-handoff', key: 'input', value: 'plain/' + slot }]
      })
    s.select([box.id])
  })
  await page.getByTestId('mode-prototype').click()
  const panel = page.getByTestId('prototype-table')
  await panel.locator('summary').click()
  const edit = panel.getByRole('textbox')
  await edit.fill('Item\tPrice\nApple\t100\nOrange')
  await expect(panel.getByRole('button', { name: 'Apply table' })).toBeDisabled()
  await edit.fill('Item\tPrice\nApple\t100\nOrange\t200\n</script><b>Test</b>\t1')
  await panel.getByRole('spinbutton').fill('32')
  await expect(panel.getByRole('button', { name: 'Apply table' })).toBeDisabled()
  await panel.getByRole('spinbutton').fill('5')
  await panel.getByRole('button', { name: 'Apply table' }).click()
  await page.getByTestId('prototype-flow').filter({ hasText: 'Catalogue' }).click()
  await page.getByTestId('prototype-play').click()
  async function filter(root: Page | Locator) {
    const input = root.getByRole('searchbox')
    await expect(root.getByRole('row')).toHaveCount(4)
    const item = root.getByLabel('Filter by Item')
    const price = root.getByLabel('Filter by Price')
    await item.selectOption({ label: 'Apple' })
    await price.selectOption({ label: '200' })
    await expect(root.getByRole('row')).toHaveCount(1)
    await price.selectOption({ label: '100' })
    await expect(root.getByRole('row')).toHaveCount(2)
    await input.fill('orange')
    await expect(root.getByRole('row')).toHaveCount(1)
    await item.selectOption({ index: 0 })
    await price.selectOption({ index: 0 })
    await input.fill('aPpLe')
    await expect(root.getByRole('row')).toHaveCount(2)
    await expect(root.getByRole('cell', { name: '100' })).toBeVisible()
    const apple = root.getByRole('row', { name: /Apple/ })
    await apple.press('Enter')
    await expect(apple).toHaveAttribute('aria-selected', 'true')
    await input.fill('')
    const orange = root.getByRole('row', { name: /Orange/ })
    await orange.click()
    await expect(orange).toHaveAttribute('aria-selected', 'true')
    await price.selectOption({ label: '200' })
    await price.selectOption({ index: 0 })
    await expect(apple).toHaveAttribute('aria-selected', 'false')
    await expect(root.getByRole('textbox').first()).toHaveValue('Orange')
    await expect(root.getByRole('textbox').last()).toHaveValue('200')
    await input.fill('xyz')
    await expect(root.getByRole('row')).toHaveCount(1)
    await root.getByRole('button', { name: /Restart/ }).click()
    await expect(root.getByRole('row')).toHaveCount(4)
    await expect(root.getByRole('searchbox')).toHaveValue('')
    await expect(price).toHaveValue('')
    await expect(orange).toHaveAttribute('aria-selected', 'false')
    await expect(root.getByRole('textbox').last()).toHaveValue('')
  }
  const player = page.getByTestId('prototype-player')
  const original = page.viewportSize()
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    await filter(player)
  }
  if (original) await page.setViewportSize(original)
  await expect(page.getByTestId('prototype-start').locator('option:checked')).toContainText(
    'Catalogue'
  )
  await player.getByRole('button', { name: /Close/ }).click()
  await page
    .locator('summary')
    .filter({ hasText: /Share flow/ })
    .click()
  async function download() {
    page.once('dialog', (d) => d.accept())
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('prototype-html').click()
    ])
    return readFile(await file.path(), 'utf8')
  }
  expect(await download()).not.toContain('Orange')
  await page.getByTestId('share-tables').check()
  const html = await download()
  expect(html).not.toContain('Internal margin')
  expect(html).not.toContain('</script><b>Test')
  const viewer = await browser.newPage({ offline: true })
  try {
    await viewer.setContent(html)
    for (const width of [390, 1440]) {
      await viewer.setViewportSize({ width, height: 850 })
      await filter(viewer)
    }
  } finally {
    await viewer.close()
  }
})

test('releasing an offer confirms exactly once, cancellation and holding a controller button do not advance twice', async () => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('Editor missing')
    const step = (name: string, x: number) =>
      s.graph.createNode('FRAME', s.state.currentPageId, { name, x, width: 360, height: 420 })
    const offer = step('Special offer', 2500),
      review = step('Confirm item', 3000),
      end = step('Delivered', 3500)
    s.graph.updateNode(offer.id, {
      prototypeStart: 'Offer',
      prototypeRules: [
        { trigger: 'MOUSE_UP', actions: [{ kind: 'NAVIGATE', target: review.id }] },
        { trigger: 'ON_CLICK', actions: [{ kind: 'NAVIGATE', target: end.id }] }
      ]
    })
    s.graph.updateNode(review.id, {
      prototypeRules: [
        { trigger: 'GAMEPAD_BUTTON', key: 0, actions: [{ kind: 'NAVIGATE', target: end.id }] }
      ]
    })
    s.graph.updateNode(end.id, {
      prototypeRules: [
        { trigger: 'GAMEPAD_BUTTON', key: 0, actions: [{ kind: 'NAVIGATE', target: offer.id }] }
      ]
    })
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [
        {
          index: 0,
          connected: true,
          mapping: 'standard',
          id: 'Test controller',
          axes: [0, 0],
          buttons: [{ pressed: document.body.dataset.testPad === 'down' }]
        }
      ]
    })
    s.select([offer.id])
  })
  await page.getByTestId('mode-prototype').click()
  await page.getByTestId('prototype-flow').filter({ hasText: 'Offer' }).click()
  await page.getByTestId('prototype-play').click()
  const player = page.getByTestId('prototype-player')
  const offer = player.getByRole('img', { name: 'Special offer' })
  await offer.hover()
  await page.mouse.down()
  await expect(offer).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(offer).toBeVisible()
  await offer.click()
  await expect(player.getByRole('img', { name: 'Confirm item' })).toBeVisible()
  const check = player.getByTestId('controller-check')
  await check.click()
  await page.evaluate(() => {
    document.body.dataset.testPad = 'down'
  })
  await expect(player.getByTestId('controller-sample')).toContainText('P1 · 0')
  await check.click()
  await expect(player.getByRole('img', { name: 'Confirm item' })).toBeVisible()
  await page.evaluate(async () => {
    delete document.body.dataset.testPad
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    })
  })
  await page.evaluate(() => {
    document.body.dataset.testPad = 'down'
  })
  const end = player.getByRole('img', { name: 'Delivered' })
  await expect(end).toBeVisible()
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )
  await expect(end).toBeVisible()
  await page.evaluate(() => {
    delete document.body.dataset.testPad
    Reflect.deleteProperty(navigator, 'getGamepads')
  })
  await player.getByRole('button', { name: /Close/ }).click()
})

test('the author can change easing and undo back to the previous custom curve', async () => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('Editor missing')
    const frame = s.graph.createNode('FRAME', s.state.currentPageId, {
      name: 'Store',
      x: 5000,
      width: 320,
      height: 500
    })
    const button = s.graph.createNode('RECTANGLE', frame.id, {
      name: 'Continue',
      prototypeClick: 'back'
    })
    s.select([button.id])
  })
  await page.getByTestId('mode-prototype').click()
  await page.getByTestId('prototype-motion').selectOption('DISSOLVE')
  const easing = page.getByLabel('Easing', { exact: true })
  await easing.selectOption('CUSTOM_CUBIC')
  await page.getByLabel('X1', { exact: true }).fill('0.41')
  await page.getByLabel('X1', { exact: true }).press('Tab')
  await easing.selectOption('CUSTOM_SPRING')
  await page.getByLabel('Damping', { exact: true }).fill('12')
  await page.getByLabel('Damping', { exact: true }).press('Tab')

  const undo = () =>
    page.evaluate(() => {
      window.openPencil?.getStore?.().undo.undo()
    })
  await undo()
  await expect(page.getByLabel('Damping', { exact: true })).toHaveValue('20')
  await undo()
  await expect(page.getByLabel('X1', { exact: true })).toHaveValue('0.41')
})

test('B96 · offline approval ignores a cancelled release and holding the controller advances only once', async ({
  browser
}) => {
  const page = await browser.newPage({ offline: true })
  const image =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const box = { x: 0, y: 0, w: 100, h: 100 }
  const html = offlineHTML([
    {
      image,
      links: [{ ...box, release: true, to: 1, motion: 450, curve: 'cubic-bezier(0.2,0,0.4,1)' }]
    },
    { image, links: [{ ...box, controller: 0, to: 2 }] },
    { image, links: [{ ...box, controller: 0, to: 0 }] }
  ])
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'getGamepads', {
        value: () => [
          {
            connected: true,
            index: 0,
            mapping: 'standard',
            id: 'Test controller',
            axes: [0, 0],
            buttons: [{ pressed: document.body.dataset.pad === 'down' }]
          }
        ]
      })
    })
    await page.setContent(html)
    await page.addStyleTag({ content: 'main img {width:300px;height:300px}' })
    const slides = page.locator('main')
    const button = page.getByRole('button', { name: 'Screen 2' })
    await button.hover()
    await page.mouse.down()
    await page.mouse.move(5, 5)
    await page.mouse.up()
    await expect(slides.nth(0)).toBeVisible()
    await button.click()
    await expect(slides.nth(1)).toBeVisible()
    expect(
      await slides.nth(1).evaluate((el) => el.getAnimations()[0]?.effect?.getTiming().easing)
    ).toContain('cubic-bezier')
    await page.evaluate(() => {
      document.body.dataset.pad = 'down'
    })
    await expect(slides.nth(2)).toBeVisible()
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          requestAnimationFrame(() => requestAnimationFrame(() => done()))
        })
    )
    await expect(slides.nth(2)).toBeVisible()
    await page.evaluate(() => {
      document.body.dataset.pad = 'up'
    })
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          requestAnimationFrame(() => done())
        })
    )
    await page.evaluate(() => {
      document.body.dataset.pad = 'down'
    })
    await expect(slides.nth(0)).toBeVisible()
  } finally {
    await page.close()
  }
})

test('B96a · exported screen moves from the requested edge, overshoots and settles, or stays still with reduced motion', async ({
  browser
}) => {
  const page = await browser.newPage({ offline: true })
  const image =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const curve = timing({ easing: 'CUSTOM_SPRING', duration: 1000, easingFunction: [160, 6, 1] })
  const html = offlineHTML([
    { image, links: [{ x: 0, y: 0, w: 100, h: 100, to: 1, motion: 1000, curve, from: 'RIGHT' }] },
    { image, links: [] }
  ])
  try {
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion })
      await page.goto('about:blank')
      await page.setContent(html)
      await page.addStyleTag({ content: 'main img{width:300px;height:300px}' })
      await page.getByRole('button', { name: 'Screen 2' }).click()
      const result = await page
        .locator('main')
        .nth(1)
        .evaluate((el) => {
          const motion = el.getAnimations()[0]
          if (!motion) return []
          motion.pause()
          return [0, 250, 1000].map((t) => {
            motion.currentTime = t
            return new DOMMatrix(getComputedStyle(el).transform).m41
          })
        })
      if (reducedMotion === 'reduce') expect(result).toEqual([])
      else {
        expect(result[0]).toBeGreaterThan(200)
        expect(result[1]).toBeLessThan(0)
        expect(result[2]).toBeCloseTo(0)
      }
    }
  } finally {
    await page.close()
  }
})

test('producer builds a three-layer montage, moves a clip and previews the combined frame', async () => {
  const { page } = editor
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Missing editor')
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Poster',
      width: 340,
      height: 180
    })
    for (const [i, name] of ['Logo', 'Product', 'Badge'].entries())
      store.graph.createNode('RECTANGLE', frame.id, {
        name,
        x: 40 + 80 * i,
        y: 40,
        width: 50,
        height: 50
      })
    store.select([frame.id])
    store.zoomToFit()
  })
  await page.getByTestId('mode-prototype').click()
  const panel = page.getByTestId('timeline')
  await panel.locator(':scope > summary').click()
  await panel.getByText('Layer tracks', { exact: true }).click()
  const layer = panel.getByLabel('Animated layer')
  const start = panel.getByLabel('Start in ms')
  for (const [i, name] of ['Logo', 'Product', 'Badge'].entries()) {
    await layer.selectOption({ label: name })
    await start.fill(String(i * 300))
    await panel.getByText('Use current keys', { exact: true }).click()
    await expect(
      panel.getByText(name + ' · ' + i * 300 + '–' + (500 + i * 300) + ' ms')
    ).toBeVisible()
  }
  await layer.selectOption({ label: 'Product' })
  await start.fill('800')
  await panel.getByRole('button', { name: 'Move clip' }).click()
  await expect(panel.getByText('Product · 800–1300 ms')).toBeVisible()
  await panel.getByText('Preview layers', { exact: true }).click()
  await expect(panel.getByAltText('Layer preview')).toBeVisible()
  await layer.selectOption({ label: 'Badge' })
  await panel.getByText('Delete clip', { exact: true }).click()
  await expect(panel.getByText('Badge · 600–1100 ms')).toHaveCount(0)
})
