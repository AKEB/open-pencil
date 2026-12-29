declare global {
  interface Window {
    pendingPilotTimers?: Set<number>
  }
}
import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()
test('inspect, wire two screens and play a return journey', async () => {
  const { page } = editor
  const { target, offset } = await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor missing')
    const pageId = store.state.currentPageId
    const first = store.graph.createNode('FRAME', pageId, {
      name: 'Welcome',
      width: 320,
      height: 400,
      status: 'ready-for-dev'
    })
    const second = store.graph.createNode('FRAME', pageId, {
      name: 'Checkout',
      prototypeStart: 'Payment',
      x: 440,
      width: 320,
      height: 400,
      prototypeClick: 'back'
    })
    store.select([first.id])
    store.zoomToFit()
    return {
      target: second.id,
      offset: (second.x + second.width / 2 - (first.x + first.width)) * store.state.zoom
    }
  })
  const byId = (id: string) => page.getByTestId(id)
  await byId('mode-inspect').click()
  await expect(byId('dev-inspect')).toContainText('Ready for dev')
  await byId('dev-inspect')
    .getByRole('button', { name: /Welcome/ })
    .click()
  await byId('dev-inspect')
    .getByRole('button', { name: /Return/ })
    .click()
  await page.keyboard.press('Delete')
  await expect(byId('dev-inspect')).toContainText('320px')
  await byId('properties-tab-code').click()
  await expect(byId('code-panel-root')).toBeVisible()
  await byId('mode-prototype').click()
  await byId('prototype-name').fill('Buy')
  await byId('prototype-name').press('Enter')
  const handle = byId('prototype-handle')
  const rect = await handle.boundingBox()
  if (!rect) throw new Error('Missing handle')
  await page.mouse.move(rect.x + 6, rect.y + 6)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width / 2 + offset, rect.y + 6, { steps: 8 })
  await page.mouse.up()
  await expect(byId('prototype-target')).toHaveValue(target)
  const link = byId('prototype-link')
  const middle = await link.evaluate((el) => {
    const path = el as SVGPathElement
    const matrix = path.getScreenCTM()
    if (!matrix) throw new Error('Missing screen transform')
    const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix)
    return { x: p.x, y: p.y }
  })
  await page.mouse.click(middle.x, middle.y)
  await expect(link).toBeFocused()
  await page.keyboard.press('Delete')
  await expect(byId('prototype-target')).toHaveValue('')
  await page.evaluate(() => window.openPencil?.getStore?.().undo.undo())
  await expect(byId('prototype-target')).toHaveValue(target)
  await page.getByRole('button', { name: 'Move up', exact: true }).last().click()
  await expect(byId('prototype-flow').first()).toContainText('Buy')
  await byId('prototype-target').selectOption('back')
  await byId('prototype-target').selectOption(target)
  await expect(byId('prototype-handle')).toBeVisible()
  await byId('prototype-play').click()
  const player = byId('prototype-player')
  await player.getByRole('img', { name: 'Welcome' }).click()
  await player.getByRole('img', { name: 'Checkout' }).click()
  await expect(player.getByRole('img', { name: 'Welcome' })).toBeVisible()
  await player.getByRole('img', { name: 'Welcome' }).click()
  await player.getByRole('button', { name: /Restart/ }).click()
  await expect(player.getByRole('img', { name: 'Welcome' })).toBeVisible()
  await page.keyboard.press('Delete')
  await byId('player-flow').selectOption(target)
  await expect(player.getByRole('img', { name: 'Checkout' })).toBeVisible()
  await expect(player.getByRole('button', { name: /Back/ })).toBeDisabled()
  await player.getByRole('button', { name: '100%' }).click()
  await expect(player.getByRole('img')).toHaveCSS('width', '320px')
  await page.keyboard.press('Escape')
  await expect(byId('prototype-target')).toHaveValue(target)
  await byId('prototype-flow').last().click()
  await expect(byId('prototype-incoming')).toContainText('Welcome')
  await byId('prototype-incoming').click()
  await expect(byId('prototype-name')).toHaveValue('Buy')
  await expect(player).toHaveCount(0)
  await byId('mode-design').click()
  await expect(byId('properties-tab-design')).toBeVisible()
})

test('a viewer can inspect across pages, navigate children and export without editing', async () => {
  const { page } = editor
  await page.reload()
  await editor.canvas.waitForInit()
  const { child, first, instance } = await page.evaluate(() => {
    window.showSaveFilePicker = undefined
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor missing')
    const g = store.graph
    const first = g.createNode('FRAME', store.state.currentPageId, {
      name: 'Start',
      width: 150,
      height: 90,
      status: 'ready-for-dev'
    })
    const page = g.addPage('Billing')
    const frame = g.createNode('FRAME', page.id, {
      name: 'Card',
      width: 330,
      height: 210,
      status: 'completed'
    })
    const child = g.createNode('RECTANGLE', frame.id, {
      name: 'Badge',
      width: 90,
      height: 55,
      fills: [{ type: 'SOLID', visible: true, opacity: 1, color: { r: 1, g: 0, b: 0, a: 1 } }]
    })
    const master = g.createNode('COMPONENT', page.id, {
      name: 'Primary button',
      width: 110,
      height: 40
    })
    const instance = g.createInstance(master.id, first.id)
    if (!instance) throw new Error('Instance missing')
    store.select([first.id])
    store.setReadOnly(true)
    return { child: child.id, first: first.id, instance: instance.id }
  })
  const byId = (id: string) => page.getByTestId(id)
  await byId('mode-inspect').click()
  await byId('handoff-child').selectOption(instance)
  await byId('handoff-main').click()
  await expect(
    byId('dev-inspect')
      .getByRole('strong')
      .filter({ hasText: /^Primary button$/ })
  ).toBeVisible()
  await byId('dev-inspect')
    .getByRole('button', { name: /Return/ })
    .click()
  await byId('handoff-index').click()
  await byId('handoff-filter').selectOption('completed')
  await byId('handoff-search').fill('billing')
  await byId('dev-inspect').getByRole('button', { name: /Card/ }).click()
  await byId('handoff-child').selectOption(child)
  await expect(byId('dev-inspect')).toContainText('#FF0000')
  for (const [source, pattern] of [
    ['react', /export function/],
    ['vue', /<template>/]
  ] as const) {
    await byId('handoff-' + source).click()
    const code = page.locator('[data-slot="code-editor"] .cm-content')
    await expect(code).toContainText(pattern)
    await expect(code).toHaveAttribute('aria-readonly', 'true')
    await byId('properties-tab-design').click()
  }
  for (const format of ['svg', 'png']) {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      byId('handoff-' + format).click()
    ])
    expect(file.suggestedFilename()).toMatch(new RegExp('\\.' + format + '$'))
    expect(await file.failure()).toBeNull()
  }
  await byId('dev-inspect')
    .getByRole('button', { name: /Return/ })
    .click()
  await expect
    .poll(() => page.evaluate(() => [...(window.openPencil?.getStore?.().state.selectedIds ?? [])]))
    .toEqual([first])
  await byId('mode-design').click()
  await page.keyboard.press('Delete')
  expect(
    await page.evaluate((id) => !!window.openPencil?.getStore?.().graph.getNode(id), first)
  ).toBe(true)
})

test('nested overlays, swap, keys, timers and viewport stay local to the player', async () => {
  const { page } = editor
  await page.reload()
  await editor.canvas.waitForInit()
  const ids = await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('Editor missing')
    const make = (name: string, i: number) =>
      s.graph.createNode('FRAME', s.state.currentPageId, {
        name,
        x: i * 500,
        width: i ? 200 : 400,
        height: i ? 180 : 500
      })
    const a = make('Home', 0),
      b = make('Menu', 1),
      c = make('Alert', 2),
      d = make('Success', 3)
    s.graph.updateNode(b.id, {
      prototypeRules: [{ trigger: 'ON_CLICK', actions: [{ kind: 'OVERLAY', target: c.id }] }]
    })
    s.graph.updateNode(c.id, {
      prototypeRules: [
        { trigger: 'ON_KEY_DOWN', key: 75, actions: [{ kind: 'SWAP', target: d.id }] }
      ]
    })
    s.graph.updateNode(d.id, {
      prototypeRules: [
        { trigger: 'AFTER_TIMEOUT', delay: 1100, actions: [{ kind: 'CLOSE' }, { kind: 'CLOSE' }] }
      ]
    })
    s.select([a.id])
    return [a.id, b.id]
  })
  const byId = (id: string) => page.getByTestId(id)
  await byId('mode-prototype').click()
  await byId('prototype-add-rule').click()
  await expect(byId('prototype-destination')).toHaveValue(ids[1])
  await byId('prototype-motion').selectOption('DISSOLVE')
  await expect(byId('prototype-target')).toHaveCount(0)
  await byId('prototype-link').focus()
  await page.keyboard.press('Delete')
  await expect(byId('prototype-destination')).toHaveCount(0)
  await page.evaluate(() => window.openPencil?.getStore?.().undo.undo())
  await expect(byId('prototype-motion')).toHaveValue('DISSOLVE')
  await byId('prototype-play').click()
  const player = byId('prototype-player')
  const img = (name: string) => player.getByRole('img', { name, exact: true })
  await img('Home').click()
  await img('Menu').click()
  await expect(img('Alert')).toBeVisible()
  await page.keyboard.press('k')
  await expect(img('Success')).toBeVisible()
  await expect(img('Menu')).toHaveCount(0)
  await byId('player-device').selectOption('390x844')
  await player.getByRole('button', { name: /Rotate/ }).click()
  await player.getByRole('button', { name: /Hotspots/ }).click()
  await page.keyboard.press('Escape')
  await expect(player).toHaveCount(0)
  await expect(byId('prototype-motion')).toHaveValue('DISSOLVE')
  await page.evaluate(() => window.openPencil?.getStore?.().undo.undo())
  await expect(byId('prototype-motion')).toHaveValue('INSTANT_TRANSITION')
})

test('author a counter, reject invalid input and reset the conditional journey', async () => {
  const { page } = editor
  await page.reload()
  await editor.canvas.waitForInit()
  const key = await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('Editor missing')
    const g = s.graph
    const root = g.createNode('FRAME', s.state.currentPageId, {
      name: 'Count up',
      width: 300,
      height: 200
    })
    g.createNode('FRAME', s.state.currentPageId, { name: 'Done', width: 300, height: 200, x: 450 })
    const collection = g.createCollection('Logic')
    const v = g.createVariable('Counter', 'FLOAT', collection.id, 0)
    s.select([root.id])
    return v.id
  })
  const id = (name: string) => page.getByTestId(name)
  await id('mode-prototype').click()
  await id('prototype-add-rule').click()
  await id('prototype-action').first().selectOption('SET_VARIABLE')
  await id('logic-variable').selectOption(key)
  const field = id('prototype-expression').first()
  await field.fill('false')
  await field.press('Enter')
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await field.fill('{Counter} + 1')
  await field.press('Enter')
  await expect(field).toHaveAttribute('aria-invalid', 'false')
  const add = page.getByRole('button', { name: '+ Action', exact: true })
  await add.first().click()
  await id('prototype-action').nth(1).selectOption('CONDITIONAL')
  const condition = id('prototype-expression').nth(1)
  await condition.fill('{Counter} >= 2')
  await condition.press('Enter')
  await add.first().click()
  await id('prototype-action').nth(2).selectOption('NAVIGATE')
  await id('prototype-play').click()
  const player = id('prototype-player')
  const start = player.getByRole('img', { name: 'Count up' })
  await start.click()
  await expect(start).toBeVisible()
  await start.click()
  await expect(player.getByRole('img', { name: 'Done' })).toBeVisible()
  await player.getByRole('button', { name: /Restart/ }).click()
  await start.click()
  await expect(start).toBeVisible()
  await page.keyboard.press('Escape')
  expect(
    await page.evaluate((v) => window.openPencil?.getStore?.().graph.resolveVariable(v), key)
  ).toBe(0)
})

test('page warnings and twenty player sessions leave no changes or pending delay', async () => {
  const { page } = editor
  await page.reload()
  await editor.canvas.waitForInit()
  const initial = await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('Editor missing')
    const a = s.graph.createNode('FRAME', s.state.currentPageId, {
      width: 240,
      height: 120,
      name: 'Pilot',
      prototypeRules: [
        {
          trigger: 'AFTER_TIMEOUT',
          delay: 12345,
          actions: [{ kind: 'NAVIGATE', target: 'missing' }]
        }
      ]
    })
    s.select([a.id])
    const pending = new Set<number>()
    const start = window.setTimeout.bind(window),
      clear = window.clearTimeout.bind(window)
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      const id = start(fn, ms, ...args)
      if (ms === 12345) pending.add(id)
      return id
    }) as typeof window.setTimeout
    window.clearTimeout = ((id?: number) => {
      if (id !== undefined) pending.delete(id)
      clear(id)
    }) as typeof window.clearTimeout
    Object.assign(window, { pendingPilotTimers: pending })
    return { id: a.id, version: s.state.sceneVersion }
  })
  const id = (s: string) => page.getByTestId(s)
  await id('mode-prototype').click()
  await id('prototype-audit').click()
  await expect(id('prototype-audit')).toContainText('1')
  const timers = () => page.evaluate(() => window.pendingPilotTimers?.size)
  for (let i = 0; i < 20; i++) {
    await id('prototype-play').click()
    await expect(id('prototype-player').getByRole('img', { name: 'Pilot' })).toBeVisible()
    expect(await timers()).toBe(1)
    await page.keyboard.press('Escape')
    await expect(id('prototype-player')).toHaveCount(0)
    expect(await timers()).toBe(0)
  }
  expect(
    await page.evaluate(() => {
      const s = window.openPencil?.getStore?.()
      if (!s) throw new Error('Editor missing')
      return { id: [...s.state.selectedIds][0], version: s.state.sceneVersion }
    })
  ).toEqual(initial)
})

test('author pins a gap and compares a changed screen at synchronized zoom', async () => {
  const { page } = editor
  await page.reload()
  await editor.canvas.waitForInit()
  const id = (s: string) => page.getByTestId(s)
  const ids = await page.evaluate(() => {
    const e = window.openPencil?.getStore?.()
    if (!e) throw new Error('Editor missing')
    const root = e.graph.createNode('FRAME', e.state.currentPageId, {
      width: 360,
      height: 400,
      name: 'Screen'
    })
    const a = e.graph.createNode('RECTANGLE', root.id, {
      x: 10,
      y: 30,
      width: 80,
      height: 80,
      name: 'One'
    })
    const b = e.graph.createNode('RECTANGLE', root.id, {
      x: 150,
      y: 30,
      width: 80,
      height: 80,
      name: 'Two'
    })
    e.select([a.id, b.id])
    e.zoomToFit()
    return [root.id, a.id, b.id]
  })
  await id('mode-inspect').click()
  await id('pin-x').click()
  await expect(id('dev-dimensions')).toContainText('60')
  await page.evaluate((ids) => window.openPencil?.getStore?.().select([ids[0]]), ids)
  await id('baseline-author').fill('Pilot')
  await id('baseline-save').click()
  await expect(id('compare-open')).toBeVisible()
  await id('mode-design').click()
  await page.evaluate((ids) => {
    const e = window.openPencil?.getStore?.()
    if (!e) throw new Error('Editor missing')
    e.updateNodeWithUndo(ids[1], { x: 40 })
    e.graph.deleteNode(ids[2])
    e.select([ids[0]])
  }, ids)
  await id('mode-inspect').click()
  await expect(id('dev-dimensions')).toHaveCount(0)
  await id('compare-open').click()
  const d = id('dev-compare')
  await expect(d).toBeVisible()
  await expect(d).toContainText('Two')
  await expect(d.locator('svg').first().locator('rect[stroke="#ef4444"]')).toHaveCount(1)
  const boxes = () =>
    d.locator('svg').evaluateAll((elements) => elements.map((el) => el.getAttribute('viewBox')))
  const [before] = await boxes()
  await id('compare-plus').click()
  const [left, right] = await boxes()
  expect(left).toEqual(right)
  expect(left).not.toEqual(before)
  await d.locator('svg').first().hover()
  await page.mouse.down()
  await page.mouse.move(260, 260, { steps: 4 })
  await page.mouse.up()
  const [panned, other] = await boxes()
  expect(panned).toEqual(other)
  expect(panned).not.toEqual(left)
  await page.keyboard.press('Escape')
  await expect(d).not.toBeVisible()
  await expect(id('compare-open')).toBeVisible()
})

test('compares a saved file in isolation and refuses an unrelated screen', async () => {
  const { page } = editor
  await page.reload()
  await editor.canvas.waitForInit()
  const id = (testId: string) => page.getByTestId(testId)
  const prior = await page.evaluate(async () => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor missing')
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Release',
      width: 320,
      height: 200
    })
    store.writeHandoff([{ id: frame.id, key: 'anchor', value: 'release-1' }])
    let bytes: number[] = []
    await store.saveFigFileCopy(async (data) => {
      bytes = Array.from(data)
    })
    store.updateNodeWithUndo(frame.id, { name: 'Current screen', width: 400 })
    store.select([frame.id])
    return { bytes, frame: frame.id }
  })
  await id('mode-inspect').click()
  const file = {
    name: 'Review.fig',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(prior.bytes)
  }
  await id('revision-file').setInputFiles(file)
  const dialog = id('dev-compare')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Review.fig')
  await expect(dialog).toContainText('Release')
  await expect(dialog).toContainText('Current screen')
  await page.keyboard.press('Escape')
  await id('mode-design').click()
  await page.evaluate((id) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor missing')
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Release',
      width: 320,
      height: 200
    })
    if (store.graph.getNode(id)?.width !== 400) throw new Error('Document changed')
    store.select([frame.id])
  }, prior.frame)
  await id('mode-inspect').click()
  await id('revision-file').setInputFiles(file)
  await expect(id('dev-inspect').getByRole('alert')).toBeVisible()
  await expect(dialog).not.toBeVisible()
})

test('layer notes, property pins, categories and threaded discussion in Inspect', async () => {
  const { page } = editor
  const layer = await page.evaluate(() => {
    const e = window.openPencil?.getStore?.()
    if (!e) throw new Error('Editor missing')
    const frame = e.graph.createNode('FRAME', e.state.currentPageId, { width: 400, height: 400 })
    const node = e.graph.createNode('RECTANGLE', frame.id, { name: 'Icon', width: 86, height: 40 })
    e.select([node.id])
    e.zoomToFit()
    return node.id
  })
  const id = (name: string) => page.getByTestId(name)
  await id('mode-inspect').click()
  await id('note-new').click()
  await id('note-groups').click()
  await id('category-name').fill('Mobile')
  await id('category-save').click()
  await id('note-text').fill('Keep size')
  await id('note-pin').selectOption('geometry/width')
  await id('note-save').click()
  await expect(id('note-card')).toContainText('86px')
  await expect(id('note-card')).toContainText('Mobile')
  await id('note-filter').selectOption('-')
  await expect(id('note-card')).toHaveCount(0)
  await id('note-filter').selectOption('')
  await id('note-edit').click()
  await id('note-text').fill('Fluid size')
  await id('note-save').click()
  await id('category-select').selectOption({ label: 'Mobile' })
  await id('category-delete').click()
  await expect(id('note-card')).toContainText('Fluid size')
  await expect(id('note-card')).not.toContainText('Mobile')
  await id('note-delete').click()
  await expect(id('note-card')).toHaveCount(0)
  await id('note-comments').click()
  await id('note-comment').fill('Can this grow?')
  await id('note-post').click()
  await expect(id('note-thread')).toContainText('Can this grow?')
  await page.evaluate((layer) => {
    const e = window.openPencil?.getStore?.()
    if (!e) throw new Error('Editor missing')
    const parent = e.graph.getNode(layer)?.parentId
    if (!parent) throw new Error('Missing parent')
    e.select([parent])
  }, layer)
  await expect(id('note-thread')).toHaveCount(0)
})

test('inspect pins four edge distances between overlapping sibling rectangles', async () => {
  const { page } = editor
  await page.reload()
  await editor.canvas.waitForInit()
  const ids = await page.evaluate(() => {
    const e = window.openPencil?.getStore?.()
    if (!e) throw new Error('Editor missing')
    const root = e.graph.createNode('FRAME', e.state.currentPageId, { width: 850, height: 544 })
    const bg = e.graph.createNode('RECTANGLE', root.id, { x: 30, y: 23, width: 797, height: 483 })
    const red = e.graph.createNode('RECTANGLE', root.id, { x: 62, y: 62, width: 247, height: 68 })
    e.select([red.id, bg.id])
    e.zoomToFit()
    return [red.id, bg.id]
  })
  const id = (s: string) => page.getByTestId(s)
  await id('mode-inspect').click()
  await expect(id('pin-x')).toHaveCount(0)
  for (const [side, n] of Object.entries({ left: 32, right: 518, top: 39, bottom: 376 })) {
    const button = id('pin-' + side)
    await expect(button).toContainText(n + ' px')
    await button.click()
    await expect(button).toBeDisabled()
    await expect(id('dev-dimensions')).toContainText(String(n))
  }
  await page.evaluate((ids) => window.openPencil?.getStore?.().select(ids), ids.reverse())
  await expect(id('pin-left')).toContainText('32 px')
})

test('inspect shows a saved vertical gap between two copies sharing an anchor', async () => {
  const { page } = editor
  await page.evaluate(() => {
    const e = window.openPencil?.getStore?.()
    if (!e) throw new Error('Editor missing')
    e.leaveCanvasView()
    const frame = e.graph.createNode('FRAME', e.state.currentPageId, { width: 850, height: 544 })
    const anchor = { pluginId: 'mglabs-handoff', key: 'anchor', value: 'copied' }
    const rect = { name: 'Rectangle 3', x: 62, width: 247, height: 68 }
    const first = e.graph.createNode('RECTANGLE', frame.id, {
      ...rect,
      y: 55,
      pluginData: [
        anchor,
        {
          pluginId: 'mglabs-handoff',
          key: 'measures',
          value: JSON.stringify([
            { kind: 'x', target: 'copied' },
            { kind: 'y', target: 'copied' }
          ])
        }
      ]
    })
    const second = e.graph.createNode('RECTANGLE', frame.id, {
      ...rect,
      y: 164,
      pluginData: [anchor]
    })
    e.select([first.id, second.id])
    e.zoomToFit()
  })
  const id = (s: string) => page.getByTestId(s)
  await id('mode-inspect').click()
  await expect(id('pin-y')).toBeDisabled()
  await expect(id('dev-dimensions').locator('text').filter({ hasText: /^41$/ })).toBeVisible()
  await expect(id('pin-y')).toContainText('41 px')
  await expect(id('pin-x')).toContainText('0 px')
})
