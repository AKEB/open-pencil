import { readFile } from 'node:fs/promises'

import { unzipSync } from 'fflate'

import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()
test('repeat orders as cards and omit the source contact column from offline handoff', async ({
  browser
}) => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('No editor')
    const frame = s.graph.createNode('FRAME', s.state.currentPageId, {
      name: 'Orders',
      width: 360,
      height: 520,
      prototypeStart: 'Orders'
    })
    const area = s.graph.createNode('RECTANGLE', frame.id, {
      x: 10,
      y: 30,
      width: 320,
      height: 400
    })
    s.select([area.id])
    s.zoomToFit()
  })
  await page.getByTestId('mode-prototype').click()
  const panel = page.getByTestId('prototype-table')
  await panel.locator('summary').click()
  const load = async (items: unknown[]) =>
    panel.getByLabel('Refresh from JSON').setInputFiles({
      name: 'orders.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ columns: ['sku', 'amount'], items }))
    })
  const order = { sku: 'Desk', amount: 120, contact: 'private@shop.example' }
  await load([])
  await expect(panel.getByRole('textbox')).toHaveValue('sku\tamount')
  await load([order, { sku: 'Chair', amount: 60 }])
  await expect(panel.getByRole('textbox')).toHaveValue('sku\tamount\nDesk\t120\nChair\t60')
  await load([{ sku: 'Missing' }])
  await expect(panel.getByText(/Invalid JSON/)).toBeVisible()
  await panel.getByRole('button', { name: 'Apply table' }).click()
  await page.getByTestId('prototype-flow').filter({ hasText: 'Orders' }).click()
  await page.getByTestId('prototype-play').click()
  const player = page.getByTestId('prototype-player')
  await player.getByRole('button', { name: /Desk/ }).click()
  await expect(player.getByRole('button', { name: /Desk/ })).toHaveAttribute('aria-pressed', 'true')
  await player.getByRole('searchbox').fill('chair')
  await expect(player.getByRole('button', { name: /Desk/ })).toHaveCount(0)
  await player.getByRole('button', { name: /Close/ }).click()
  await page
    .locator('summary')
    .filter({ hasText: /Share flow/ })
    .click()
  await page.getByTestId('share-tables').check()
  page.once('dialog', (d) => d.accept())
  const file = page.waitForEvent('download')
  await page.getByTestId('prototype-html').click()
  const html = await readFile(await (await file).path(), 'utf8')
  expect(html).not.toContain('private@')
  const viewer = await browser.newPage({ offline: true })
  try {
    await viewer.setContent(html)
    const cards = viewer.locator('.record-cards tbody tr:visible')
    await expect(cards).toHaveCount(2)
    await viewer.getByRole('searchbox').fill('desk')
    await expect(cards).toHaveCount(1)
    await cards.first().press('Enter')
    await expect(cards.first()).toHaveAttribute('aria-selected', 'true')
  } finally {
    await viewer.close()
  }
})

test('a marketing editor creates paired artwork in one step and can undo both formats together', async () => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('No editor')
    const source = s.graph.createNode('FRAME', s.state.currentPageId, {
      width: 760,
      height: 360,
      name: 'Master'
    })
    s.select([source.id])
    s.zoomToFit()
  })
  await page.getByTestId('mode-inspect').click()
  await page.locator('summary').filter({ hasText: 'Campaign assets' }).click()
  const panel = page.getByTestId('campaign-kits')
  await panel.locator('summary').first().click()
  await panel.getByRole('button', { name: 'leaf' }).click()
  await panel.getByLabel('Campaign title').fill('Winter')
  await panel.getByRole('button', { name: 'Create 768 and 1440' }).click()
  const layers = page.getByTestId('layers-item').filter({ hasText: /Winter · (768|1440)/ })
  await expect(layers).toHaveCount(2)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(layers).toHaveCount(0)
  await expect(page.getByTestId('layers-item').filter({ hasText: 'Master' })).toHaveCount(1)
})

test('a coordinator imports a registration table, rejects a fake picture and inserts both screens with the chosen banner', async () => {
  const { page } = editor
  await page.getByTestId('mode-prototype').click()
  const panel = page.getByTestId('order-form')
  await panel.locator(':scope > summary').click()
  const materials = panel.getByTestId('form-materials')
  await materials.locator(':scope > summary').click()
  await materials.getByLabel('Field table TSV').setInputFiles({
    name: 'schedule.tsv',
    mimeType: 'text/tab-separated-values',
    buffer: Buffer.from('field\ttype\nИмя\ttext\nДень\tdate')
  })
  await expect(panel.getByLabel('Calendar field')).toHaveValue('День')
  const file = materials.getByLabel('Form banner')
  await file.setInputFiles({
    name: 'script.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<html>')
  })
  await expect(materials.getByRole('alert')).toBeVisible()
  await file.setInputFiles({
    name: 'beach.png',
    mimeType: 'image/png',
    buffer: await page.screenshot({ scale: 'css', clip: { x: 0, y: 0, width: 16, height: 9 } })
  })
  await expect(materials.getByRole('alert')).toHaveCount(0)
  await expect(panel.locator(':scope > pre')).toContainText('"width":16')
  await panel.getByTestId('insert-checkout').click()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = window.openPencil?.getStore?.()
        if (!s) return 0
        return s.graph
          .getChildren(s.state.currentPageId)
          .filter((n) =>
            s.graph
              .getChildren(n.id)
              .some((a) => a.name === 'Banner' && a.fills[0].type === 'IMAGE')
          ).length
      })
    )
    .toBe(2)
})

test('a campaign ZIP contains both requested backgrounds and keeps the locked mark in each PNG', async () => {
  const { page } = editor
  await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('No editor')
    const solid = (r: number, g: number, b: number) => [
      { type: 'SOLID' as const, color: { r, g, b, a: 1 }, opacity: 1, visible: true }
    ]
    const root = s.graph.createNode('FRAME', s.state.currentPageId, {
      name: 'Sale',
      width: 768,
      height: 432,
      fills: solid(1, 1, 1)
    })
    s.graph.createNode('RECTANGLE', root.id, {
      name: 'Logo',
      locked: true,
      x: 32,
      y: 24,
      width: 84,
      height: 74,
      fills: solid(1, 0, 0)
    })
    s.graph.createNode('TEXT', root.id, {
      name: '@slot/title',
      text: 'Sale',
      x: 240,
      y: 90,
      width: 120,
      height: 36
    })
    s.select([root.id])
  })
  await page.getByTestId('mode-inspect').click()
  await page.locator('summary').filter({ hasText: 'Campaign assets' }).click()
  await page.locator('summary').filter({ hasText: 'Background for copy' }).click()
  await page.getByLabel('Solid colour', { exact: true }).fill('#003366')
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: /Download two PNGs/ }).click()
  const archive = unzipSync(await readFile(await (await file).path()))
  expect(Object.keys(archive).sort()).toEqual(['campaign-1440.png', 'campaign-768.png'])
  for (const width of [768, 1440]) {
    const stats = await page.evaluate(
      async (bytes) => {
        const image = await createImageBitmap(
          new Blob([new Uint8Array(bytes)], { type: 'image/png' })
        )
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const g = canvas.getContext('2d')
        if (!g) throw new Error('No canvas')
        g.drawImage(image, 0, 0)
        const pixel = (x: number, y: number) => [...g.getImageData(x, y, 1, 1).data]
        const result = { width: image.width, background: pixel(4, 4), logo: pixel(60, 60) }
        image.close()
        return result
      },
      Array.from(archive['campaign-' + width + '.png'])
    )
    expect(stats).toEqual({ width, background: [0, 51, 102, 255], logo: [255, 0, 0, 255] })
  }
})

test('a pen artist varies pressure along a stroke without creating a second mouse stroke', async () => {
  const { page, canvas } = editor
  await page.getByTestId('mode-design').click()
  const box = await canvas.canvas.boundingBox()
  if (!box) throw new Error('No canvas')
  await page.mouse.click(box.x + 70, box.y + 80)
  await page.keyboard.press('Shift+KeyP')
  await page.getByLabel('Pressure nib').check({ timeout: 8000 })
  await page.getByLabel('Pressure exponent').press('End')
  await expect(page.getByLabel('Pressure exponent')).toHaveValue('3')
  await page.getByLabel('Custom profile').check()
  await page.getByTestId('pen-tip').getByRole('slider').last().press('Home')
  await expect(page.getByTestId('pen-tip').getByRole('slider').last()).toHaveValue('0.1')
  const progress = await page.getByTestId('canvas-element').evaluate((c) => {
    const counts: number[] = []
    const b = c.getBoundingClientRect()
    function pen(type: string, x: number, pressure: number) {
      c.dispatchEvent(
        new PointerEvent(type, {
          pointerType: 'pen',
          pointerId: 9,
          clientX: b.left + x,
          clientY: b.top + 200,
          pressure,
          bubbles: true,
          cancelable: true,
          buttons: type === 'pointerup' ? 0 : 1,
          button: 0
        })
      )
    }
    const sample = () =>
      counts.push(window.openPencil?.getStore?.()?.state.pencilState?.points.length ?? 0)
    pen('pointerdown', 120, 0.1)
    sample()
    pen('pointermove', 160, 0.45)
    sample()
    pen('pointermove', 200, 1)
    sample()
    pen('pointerup', 200, 0)
    return counts
  })
  expect(progress).toEqual([1, 2, 3])
  await expect(page.getByTestId('pressure-range')).toContainText('10–100%')
  const points = await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('No editor')
    const shapes = Array.from(store.graph.getAllNodes()).filter((n) => n.type === 'VECTOR')
    return shapes.map((s) => s.vectorNetwork?.vertices.map((p) => p.y) ?? [])
  })
  expect(points).toHaveLength(1)
  const [ys] = points
  expect(ys).toHaveLength(6)
  expect(Math.abs(ys[5] - ys[0])).toBeLessThan(Math.abs(ys[3] - ys[2]))
})

test('a designer changes brands, declines an update, then accepts it and keeps the new brand on both screens', async () => {
  const { page } = editor
  await page.getByTestId('mode-prototype').click()
  const panel = page.getByTestId('order-form')
  if (!(await panel.evaluate((n) => n.hasAttribute('open'))))
    await panel.locator(':scope > summary').click()
  const section = panel.getByTestId('form-materials')
  if (!(await section.evaluate((n) => n.hasAttribute('open'))))
    await section.locator(':scope > summary').click()
  const light = '#ffffff',
    dark = '#000000'
  const brands = [
    { name: 'Day', theme: { background: light, foreground: dark, accent: dark, font: 'Inter' } },
    { name: 'Night', theme: { background: dark, foreground: light, accent: light, font: 'Arial' } }
  ]
  const load = (version: number) =>
    section.getByLabel('Component kit JSON').setInputFiles({
      name: 'kit.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          format: 'form-kit/1',
          name: 'Store',
          version,
          brands,
          components: {
            button: { key: 'button', height: 48, radius: version * 4 },
            input: { key: 'input', height: 41, radius: 4 }
          }
        })
      )
    })
  await section.getByRole('button', { name: 'Remove attachments and theme' }).click()
  await load(2)
  const brand = section.getByRole('combobox', { name: 'Brand', exact: true })
  await brand.selectOption('Night')
  await load(1)
  await expect(section.getByRole('alert')).toBeVisible()
  await load(3)
  await section.getByText('Keep current').click()
  await expect(section.getByText('Store v2')).toBeVisible()
  await load(3)
  await section.getByText('Replace with Store v3').click()
  await expect(brand).toHaveValue('Night')
  await panel.getByTestId('insert-checkout').click()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        if (!store) return []
        return store.graph.getChildren(store.state.currentPageId).flatMap((n) => {
          const nodes = store.graph.getChildren(n.id)
          return nodes.some((a) => a.name === 'Submit' && a.cornerRadius === 12)
            ? [nodes.find((a) => a.name === 'Heading')?.fontFamily]
            : []
        })
      })
    )
    .toEqual(['Arial', 'Arial'])
})
