import { readFile } from 'node:fs/promises'

import { unzipSync } from 'fflate'

import type * as Comments from '@open-pencil/scene-graph/comments'

import { expect, test } from '#tests/e2e/fixtures'
import { setupHandoff } from '#tests/helpers/handoff'
import { localModel } from '#tests/helpers/model-material'

const { editor, id, drop, inspect } = setupHandoff()
test.use({
  storageState: async ({ baseURL }, use) => {
    if (!baseURL) throw new Error('No editor URL')
    await use({
      cookies: [],
      origins: [{ origin: new URL(baseURL).origin, localStorage: localModel(false) }]
    })
  }
})

async function localReply(reply: (call: number) => unknown) {
  const calls: string[] = []
  await editor.page.route('http://127.0.0.1:29102/**', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 })
    calls.push(route.request().postData() ?? '')
    await route.fulfill({
      json: {
        id: 'local',
        model: 'synthetic-reader',
        created: 1,
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: { role: 'assistant', content: JSON.stringify(reply(calls.length)) }
          }
        ]
      }
    })
  })
  return calls
}
test('F091 · a facilitator groups rotated ideas by subject and undo restores the entire board', async () => {
  const { page } = editor
  const calls = await localReply(() => ({
    summary: 'Two payment ideas',
    slides: [
      { topic: 'Payment', note: 'Read receipt' },
      { topic: 'Account', note: 'Use passkey' },
      { topic: 'Payment', note: 'Confirm price' }
    ]
  }))
  const keys = await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Missing editor')
    const keys = ['Receipt', 'Passkey', 'Price'].map((text, i) => {
      const card = store.graph.createNode('STICKY', store.state.currentPageId, {
        x: 17 * i,
        y: 10 * i,
        width: 200,
        height: 80,
        rotation: i === 1 ? -90 : 90
      })
      store.graph.createNode('TEXT', card.id, { text })
      store.graph.createNode('TEXT', card.id, { text: 'Hidden author', visible: false })
      return card.id
    })
    store.select(keys)
    return keys
  })
  const positions = () =>
    page.evaluate(
      (keys) =>
        keys.map((key) => {
          const n = window.openPencil?.getStore?.().graph.getNode(key)
          if (!n) throw new Error('Lost a card')
          return [n.x, n.y, n.rotation]
        }),
      keys
    )
  const original = await positions()
  await id('mode-prototype').click()
  const box = id('selection-assistant')
  await box.locator(':scope > summary').click()
  await box.getByLabel('Task', { exact: true }).selectOption('slides')
  await box.getByText('Read selection', { exact: false }).click()
  const send = box.getByText('Send reviewed headlines', { exact: false })
  if (process.env.VITE_MGLABS_AI_LOCAL_ONLY !== 'on') {
    await expect(send).toHaveCount(0)
    return
  }
  await send.click()
  await expect(box.getByLabel('Summary', { exact: true })).toHaveValue('Two payment ideas')
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatch(/Receipt.*Passkey.*Price/)
  expect(calls[0]).not.toContain('Hidden author')
  expect(await positions()).toEqual(original)
  await box.getByText('Arrange stickies by topic', { exact: false }).click()
  const [receipt, login, price] = await positions()
  expect(price[0]).toBeCloseTo(receipt[0])
  expect(price[1] - receipt[1]).toBeGreaterThanOrEqual(200)
  expect(login[0] - receipt[0]).toBeGreaterThanOrEqual(80)
  expect([receipt[2], login[2], price[2]]).toEqual([90, -90, 90])
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(positions).toEqual(original)
})
test('F089 · deleting one decision removes the old summary and the next request includes only the surviving quote', async () => {
  const { page } = editor
  const calls = await localReply((n) => (n === 1 ? [1, 1] : [1]))
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Missing editor')
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
      width: 400,
      height: 400,
      name: 'Shipping'
    })
    store.select([frame.id])
    store.zoomToFit()
  })
  await id('mode-inspect').click()
  await id('note-comments').click()
  for (const decision of ['Ship today', 'Price approved']) {
    await id('note-comment').fill(decision)
    await id('note-post').click()
  }
  const summary = page.getByText('Decisions in open discussions', { exact: true })
  if (process.env.VITE_MGLABS_AI_LOCAL_ONLY !== 'on') {
    await expect(summary).toHaveCount(0)
    return
  }
  await summary.click()
  const box = summary.locator('..')
  const send = box.getByText('Send this text to the local model')
  const quotes = box.locator('[aria-live=polite] button')
  await send.click()
  await expect(quotes).toHaveCount(2)
  expect(calls[0]).toContain('Ship today')
  expect(calls[0]).toContain('Price approved')
  // Apply a collaborator's deletion without closing the facilitator's review panel.
  await page.evaluate(async () => {
    const source = '/packages/scene-graph/src/comments/index.ts'
    const ops: typeof Comments = await import(source)
    const graph = window.openPencil?.getStore?.().graph
    if (!graph) throw new Error('Missing editor')
    const threads = ops.readComments(graph)
    const withdrawn = threads.find((t) => t.text === 'Ship today')
    if (!withdrawn) throw new Error('Missing decision')
    ops.writeComments(
      graph,
      ops.editCommentThread(threads, withdrawn.id, ops.commentTimestamp(), ops.deleteCommentThread)
    )
  })
  await expect(id('note-thread')).toHaveCount(1)
  await expect(id('note-thread')).toContainText('Price approved')
  await expect(quotes).toHaveCount(0)
  await send.click()
  await expect(quotes).toHaveText(['Price approved'])
  expect(calls).toHaveLength(2)
  expect(calls[1]).toContain('Price approved')
  expect(calls[1]).not.toContain('Ship today')
})

if (process.env.VITE_MGLABS_AI_LOCAL_ONLY === 'on') {
  test('F116 · the generated brand background leaves both the locked mark and the adjacent swatch intact', async () => {
    const { page } = editor
    const source = await page.evaluate(() => {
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
      s.graph.createNode('RECTANGLE', root.id, {
        name: 'Price tab',
        x: 136,
        y: 32,
        width: 64,
        height: 64,
        fills: solid(0, 1, 0)
      })
      s.select([root.id])
      return root.id
    })
    await page.getByTestId('mode-inspect').click()
    await page.locator('summary').filter({ hasText: 'Campaign assets' }).click()
    await page.locator('summary').filter({ hasText: 'Background for copy' }).click()
    const panel = page.locator('summary').filter({ hasText: 'Background for copy' }).locator('..')
    const calls = await localReply(() => ({ hex: '#003366' }))
    await panel.getByPlaceholder('Local model request').fill('Use the navy background')
    await panel.getByText('Generate plan', { exact: true }).click()
    await panel.getByText('Replace draft', { exact: true }).click()
    await expect(panel.getByText('Reset background')).toBeVisible()
    expect(calls).toHaveLength(1)
    expect(calls[0]).not.toMatch(/Price tab|Logo/)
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
          const result = {
            width: image.width,
            background: pixel(4, 4),
            logo: pixel(60, 60),
            swatch: pixel(160, 50)
          }
          image.close()
          return result
        },
        Array.from(archive['campaign-' + width + '.png'])
      )
      expect(stats).toEqual({
        width,
        background: [0, 51, 102, 255],
        logo: [255, 0, 0, 255],
        swatch: [0, 255, 0, 255]
      })
    }
    expect(
      await page.evaluate(
        (key) => window.openPencil?.getStore?.().graph.getNode(key)?.fills[0].color,
        source
      )
    ).toMatchObject({ r: 1, g: 1, b: 1 })
  })

  if (process.env.VITE_MGLABS_FORM_KITS === 'on') {
    test('F046 · a revoked or replaced kit cannot supply generated checkout styles even after model review', async () => {
      const { page } = editor
      const calls = await localReply(() => ({
        title: 'Reserve seat',
        fields: ['Name'],
        button: 'Save'
      }))
      const theme = {
        background: '#ffffff',
        foreground: '#000000',
        accent: '#000000',
        font: 'Inter'
      }
      const kit = {
        format: 'form-kit/1',
        name: 'Store',
        version: 2,
        brands: [
          { name: 'Day', theme },
          { name: 'Night', theme: { ...theme, font: 'PrivateTypeface' } }
        ],
        components: {
          button: { key: 'button', height: 48, radius: 8 },
          input: { key: 'input', height: 41, radius: 4 }
        }
      }
      let version = 2
      await page.route('**/form-kits/Store.json', (route) =>
        version ? route.fulfill({ json: { ...kit, version } }) : route.fulfill({ status: 403 })
      )
      await id('mode-prototype').click()
      const panel = id('order-form')
      await panel.locator(':scope > summary').click()
      const section = panel.getByTestId('form-materials')
      if (!(await section.evaluate((n) => n.hasAttribute('open'))))
        await section.locator(':scope > summary').click()
      await section.getByLabel('Component kit JSON').setInputFiles({
        name: 'store.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(kit))
      })
      await expect(section.getByText('Store v2')).toBeVisible()
      const title = panel.getByLabel('Title', { exact: true })
      const before = await title.inputValue()
      await panel.getByPlaceholder('Local model request').fill('Build the reservation screen')
      await panel.getByText('Review structure before generation').click()
      await panel.getByText('Confirm and generate plan').click()
      await expect(panel.getByLabel('Edit generated plan')).toBeVisible()
      expect(calls).toHaveLength(1)
      expect(calls[0]).toContain('Store')
      expect(calls[0]).not.toContain('PrivateTypeface')
      const replace = panel.getByText('Replace draft')
      const rejected = panel.getByText('Library changed or unavailable', { exact: false })
      for (const next of [3, 0]) {
        version = next
        const response = page.waitForResponse('**/form-kits/Store.json')
        await replace.click()
        await response
        await expect(rejected).toBeVisible()
        await expect(title).toHaveValue(before)
      }
      version = 2
      await replace.click()
      await expect(title).toHaveValue('Reserve seat')
      expect(calls).toHaveLength(1)
    })
  }
}

if (process.env.VITE_MGLABS_AI_LOCAL_ONLY === 'on') {
  test('F128 · a presenter exports a branded meeting plan and moves the marked slide without losing the speaker notes', async () => {
    const { page } = editor
    const calls = await localReply(() => ({
      summary: 'Release plan',
      slides: [
        { topic: 'Store', note: 'Explain refund' },
        { topic: 'Identity', note: 'Show login' },
        { topic: 'Store', note: 'Collect card' }
      ]
    }))
    await page.evaluate(() => {
      const s = window.openPencil?.getStore?.()
      if (!s) throw new Error('Missing editor')
      s.select(
        ['Refund', 'Login', 'Payment'].map(
          (text, i) => s.graph.createNode('TEXT', s.state.currentPageId, { text, y: i * 75 }).id
        )
      )
    })
    await id('mode-prototype').click()
    const box = id('selection-assistant')
    await box.locator(':scope > summary').click()
    await box.getByLabel('Task', { exact: true }).selectOption('slides')
    await box.getByText('Read selection', { exact: false }).click()
    await box.getByPlaceholder('Model instruction').fill('Put all store decisions together')
    await box.getByText('Send reviewed headlines', { exact: false }).click()
    await expect(box.getByLabel('Summary', { exact: true })).toHaveValue('Release plan')
    expect(calls[0]).toContain('Put all store decisions together')
    await box.getByText('Brand theme from JSON').click()
    await box.getByLabel('Brand theme', { exact: true }).fill(
      JSON.stringify({
        background: '#102030',
        foreground: '#ffffff',
        accent: '#ffddaa',
        font: 'Arial'
      })
    )
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      box.getByText('Download .fig with notes').click()
    ])
    await drop(await readFile(await download.path()), 'Meeting.fig')
    await expect(page.getByRole('tab', { name: /Meeting/, selected: true })).toBeVisible()
    const read = () =>
      page.evaluate(() => {
        const s = window.openPencil?.getStore?.()
        if (!s) throw new Error('Missing editor')
        const grid = s.graph.getChildren(s.state.currentPageId).find((n) => n.type === 'SLIDE_GRID')
        if (!grid) return []
        return s.graph
          .getChildren(grid.id)
          .flatMap((row) => s.graph.getChildren(row.id))
          .map((n) => {
            const children = s.graph.getChildren(n.id)
            const title = children.find((c) => c.name === 'Headline')
            const { r, g, b } = n.fills[0].color
            return {
              title: title?.text,
              font: title?.fontFamily,
              note: n.slide?.notes,
              background: [r, g, b].map((v) => Math.round(v * 255)),
              mark: children.some((c) => c.name === 'Store logo' && c.locked)
            }
          })
      })
    const expected = [
      ['Refund', 'Explain refund'],
      ['Payment', 'Collect card'],
      ['Login', 'Show login']
    ].map(([title, note]) => ({
      title,
      note,
      font: 'Arial',
      background: [16, 32, 48],
      mark: false
    }))
    await expect.poll(read).toEqual(expected)
    // The designer supplies a local mark after generating the plan. The model never receives it.
    await page.evaluate(() => {
      const s = window.openPencil?.getStore?.()
      if (!s) throw new Error('Missing editor')
      const grid = s.graph.getChildren(s.state.currentPageId).find((n) => n.type === 'SLIDE_GRID')
      if (!grid) throw new Error('Missing deck')
      const row = s.graph.getChildren(grid.id)[0]
      const payment = s.graph.getChildren(row.id)[1]
      s.graph.createNode('RECTANGLE', payment.id, {
        name: 'Store logo',
        x: 40,
        y: 40,
        width: 20,
        height: 20,
        locked: true
      })
      s.graph.insertChildAt(payment.id, row.id, 0)
    })
    page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'Ready.fig' : undefined))
    const [saved] = await Promise.all([
      page.waitForEvent('download'),
      page.keyboard.press('Meta+Shift+s')
    ])
    await drop(await readFile(await saved.path()), 'Ready.fig')
    await expect(page.getByRole('tab', { name: /Ready/, selected: true })).toBeVisible()
    await expect.poll(read).toEqual([{ ...expected[1], mark: true }, expected[0], expected[2]])
    expect(calls).toHaveLength(1)
  })
}

if (process.env.MGLABS_SIGNED_REVIEW === '1') {
  test('F170 F171 · a signed inspector cannot be edited by hand and is unavailable after removal', async () => {
    await id('mode-inspect').click()
    await inspect('Basket')
    const panel = id('inspect-widget')
    await panel.locator('summary').first().click()
    const catalog = panel.getByRole('group', { name: 'Extension catalog' })
    const json = panel.getByLabel('JSON', { exact: true })
    const save = panel.getByText('Download IDE snapshot')
    await expect(json).toHaveJSProperty('readOnly', true)
    await expect(json).toHaveValue('')
    await expect(save).toHaveCount(0)
    await expect(catalog.getByText('Price v1')).toBeVisible()
    await catalog.getByRole('button', { name: 'Install Price' }).click()
    await expect(save).toHaveCount(0)
    await catalog.getByRole('button', { name: 'Use Price' }).click()
    await expect(json).toHaveValue(/"width"/)
    await expect(json).toHaveJSProperty('readOnly', true)
    await expect(save).toBeVisible()
    await catalog.getByRole('button', { name: 'Remove Price' }).click()
    await expect(save).toHaveCount(0)
    await expect(json).toHaveValue('')
    await expect(catalog.getByRole('button', { name: 'Use Price' })).toHaveCount(0)
  })
}
