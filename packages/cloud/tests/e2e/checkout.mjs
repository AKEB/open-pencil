// Start the editor with VITE_MGLABS_PROTOTYPE_EDIT=on bun run dev --port 27921
import assert from 'node:assert/strict'

import { actor, testApp } from '#cloud-tests/integration/server/documents/publication-context'
import { chromium, webkit, expect, selectors } from '@playwright/test'

selectors.setTestIdAttribute('data-test-id')
async function checkout() {
  const store = window.openPencil.getStore()
  const g = store.graph,
    page = store.state.currentPageId
  g.addCollection({
    id: 'purchase',
    name: 'Order',
    defaultModeId: 'current',
    modes: [{ modeId: 'current', name: 'Current' }],
    variableIds: []
  })
  g.addVariable({
    id: 'paid',
    collectionId: 'purchase',
    type: 'BOOLEAN',
    name: 'Paid',
    valuesByMode: { current: false },
    description: '',
    hiddenFromPublishing: false,
    codeSyntax: {}
  })
  const frames = ['Order', 'Details', 'Receipt', 'Cancelled'].map((name, index) => {
    const frame = g.createNode('FRAME', page, {
      name,
      width: 320,
      height: 480,
      x: index * 360,
      ...(!index ? { prototypeStart: 'Market' } : {})
    })
    g.createNode('TEXT', frame.id, { text: name, width: 200, height: 36 })
    for (let i = 0; i <= index; i++)
      g.createNode('RECTANGLE', frame.id, {
        x: 20,
        y: 56 + i * 80,
        width: 250,
        height: 38,
        pluginData: [{ pluginId: 'mglabs-handoff', key: 'input', value: 'plain/' + (i + 1) }]
      })
    return frame
  })
  const [order, details, receipt, cancel] = frames
  const nav = (target) => ({ kind: 'NAVIGATE', target: target.id })
  const rule = (key, ...actions) => ({ trigger: 'ON_KEY_DOWN', key, actions })
  g.updateNode(order.id, {
    prototypeRules: [
      rule(66, { kind: 'SET_VARIABLE', variableId: 'paid', value: true }, nav(details)),
      rule(67, nav(details))
    ]
  })
  g.updateNode(details.id, {
    prototypeRules: [
      rule(68, {
        kind: 'CONDITIONAL',
        branches: [
          { condition: { aliasId: 'paid' }, actions: [nav(receipt)] },
          { actions: [nav(cancel)] }
        ]
      })
    ]
  })
  store.select([order.id])
  return order.id
}

// Keyboard.press has no Playwright action timeout. Allow the frame to finish
// transferring focus before dispatching the next shortcut and bound the wait.
async function shortcut(page, field, key) {
  await field.press('Escape')
  await expect(field).not.toBeFocused()
  await field.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => resolve(true))
      })
  )
  let timer
  try {
    await Promise.race([
      page.keyboard.press(key),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Player did not finish shortcut ' + key)), 20000)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}
async function check(label, page, root, restart) {
  page.setDefaultTimeout(20000)
  for (const [key, outcome] of [
    ['b', 3],
    ['c', 4]
  ]) {
    const field = (n) => root.getByRole('textbox', { name: 'Demo ' + n, exact: true })
    await expect(field(1)).toHaveValue('')
    await expect(root.getByRole('textbox')).toHaveCount(1)
    await field(1).fill('Visitor47')
    await shortcut(page, field(1), key)
    await expect(root.getByRole('textbox')).toHaveCount(2)
    await expect(field(1)).toHaveValue('Visitor47')
    await field(2).fill('Seat14')
    await shortcut(page, field(2), 'd')
    await expect(root.getByRole('textbox')).toHaveCount(outcome)
    await expect(field(1)).toHaveValue('Visitor47')
    await expect(field(2)).toHaveValue('Seat14')
    await restart.click()
  }
  await expect(root.getByRole('textbox')).toHaveCount(1)
  await expect(root.getByRole('textbox')).toHaveValue('')
  process.stdout.write(label + ' passed\n')
}
async function cloud(browser, slides) {
  const ctx = await testApp(actor, true)
  const requests = []
  const upstream = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => ctx.app.fetch(req) })
  const proxy = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (req) => {
      const url = new URL(req.url)
      requests.push(url.pathname + url.search)
      assert.equal(req.method, 'GET')
      return fetch(new URL(url.pathname + url.search, upstream.url), {
        headers: { 'sec-fetch-dest': req.headers.get('sec-fetch-dest') ?? 'empty' },
        redirect: 'manual'
      })
    }
  })
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Market' }
    })
    const post = async (suffix, data) =>
      ctx.app.request('/api/presentations/manage/' + document.id + suffix, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })
    const res = await post('', { hours: 1, screens: slides })
    assert.equal(res.status, 200)
    const { token } = await res.json()
    assert.equal((await post('/guest', { token, guestId: 'client' })).status, 200)
    ctx.setActor({ userId: 'client', name: 'Client', email: 'client@example.org' })
    const page = await browser.newPage({ locale: 'en-US' })
    const link = proxy.url.href + 'api/presentations/' + token + '/play'
    await page.goto(link)
    await check(
      'Cloud',
      page,
      page.frameLocator('iframe'),
      page.getByRole('button', { name: 'Restart' })
    )
    assert.equal(page.url(), link)
    assert.ok(requests.length >= 8)
    assert.doesNotMatch(requests.join(' '), /Visitor47|Seat14/)
    await page.close()
  } finally {
    proxy.stop(true)
    upstream.stop(true)
    await ctx.runtime.close()
  }
}
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    const page = await browser.newPage({ locale: 'en-US' })
    page.on('pageerror', (error) => process.stderr.write(error.message + '\n'))
    page.setDefaultTimeout(12000)
    await page.goto('http://127.0.0.1:27921/?test')
    await page
      .getByTestId('canvas-element')
      .and(page.locator('[data-ready="1"]'))
      .waitFor({ timeout: 60000 })
    const start = await page.evaluate(checkout)
    await page.getByTestId('mode-prototype').click()
    await page.getByTestId('prototype-flow').filter({ hasText: 'Market' }).click()
    await page.getByTestId('prototype-play').click()
    const viewer = page.getByTestId('prototype-player')
    await check(
      engine.name() + ' editor',
      page,
      viewer,
      viewer.getByRole('button', { name: /Restart|Сначала/ })
    )
    await viewer.getByRole('button', { name: /Close|Закрыть/ }).click()
    const { html, slides } = await page.evaluate(async (id) => {
      const { presentation, encodeScrollKeys } =
        await import('/src/app/editor/handoff/presentation.ts')
      const { offlineHTML } = await import('/src/app/editor/handoff/offline.ts')
      const store = window.openPencil.getStore()
      const local = await presentation(store, id, true)
      const shared = await presentation(store, id)
      if (local.skipped || shared.skipped) throw new Error(JSON.stringify(shared.omissions))
      return { html: offlineHTML(local.slides), slides: shared.slides.map(encodeScrollKeys) }
    }, start)
    assert.doesNotMatch(html + JSON.stringify(slides), /Visitor47|Seat14/)
    const file = await browser.newPage({ offline: true })
    await file.setContent(html)
    await check('HTML', file, file, file.getByRole('button', { name: /Restart|Сначала/ }))
    await cloud(browser, slides)
  } finally {
    await browser.close()
  }
}
