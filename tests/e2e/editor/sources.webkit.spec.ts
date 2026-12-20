import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Dialog } from '@playwright/test'
import { unzipSync } from 'fflate'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { setupHandoff } from '#tests/helpers/handoff'
import { approveMaterials, localModel } from '#tests/helpers/model-material'
import { teamTypeface } from '#tests/helpers/team-typeface'

const { editor, id, inspect, drop } = setupHandoff()
test('a developer links two GitHub organizations, loses one before applying, and safely imports the other', async () => {
  const { page } = editor
  const key = (name: string) => 'github_pat_' + name.repeat(24)
  let revoked = false
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request()
    const org = request.headers()['authorization'] === 'Bearer ' + key('red') ? 'red' : 'blue'
    const url = new URL(request.url())
    if (org === 'red' && revoked) return route.fulfill({ status: 401 })
    if (url.pathname === '/user/repos')
      return route.fulfill({
        json: ['red', 'blue'].map((login) => ({
          name: login + '-kit',
          owner: { login, type: 'Organization' },
          permissions: { pull: true }
        }))
      })
    if (url.pathname !== '/repos/' + org + '/' + org + '-kit/contents/mglabs.json')
      return route.fulfill({ status: 404 })
    return route.fulfill({
      json: {
        version: 1,
        components: [
          {
            layer: 'Button',
            mapping: {
              version: 1,
              name: 'ApprovedButton',
              from: '@' + org + '/ui',
              props: { title: '$name' }
            }
          }
        ]
      }
    })
  })
  await id('mode-inspect').click()
  await inspect('Button')
  await page
    .locator('summary')
    .filter({ hasText: /Code mapping/ })
    .click()
  const panel = id('github-library')
  await panel.locator('summary').click()
  for (const org of ['blue', 'red']) {
    await panel.getByLabel('Organization', { exact: true }).fill(org)
    await panel.getByLabel('GitHub token').fill(key(org))
    await panel.getByText('Connect organization').click()
    await expect(panel.getByLabel('GitHub token')).toHaveValue('')
    await expect(panel.locator('option')).toHaveText(['Choose repository', org + '-kit'])
  }
  async function review(org: string) {
    await panel.getByLabel('GitHub repository').selectOption(org + '-kit')
    await panel.getByLabel('GitHub commit').fill('a'.repeat(40))
    await panel.getByText('Review GitHub').click()
    await expect(panel.getByText('Apply GitHub mappings')).toBeVisible()
  }
  await review('red')
  revoked = true
  await panel.getByText('Apply GitHub mappings').click()
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(panel.getByText('red', { exact: true })).toHaveCount(0)
  await panel.getByText('blue', { exact: true }).click()
  await review('blue')
  await panel.getByText('Apply GitHub mappings').click()
  await expect(id('dev-inspect').locator('pre').filter({ hasText: '@blue/ui' })).toBeVisible()
  await panel.getByText('Disconnect blue').click()
  await expect(panel.getByText('blue', { exact: true })).toHaveCount(0)
})

test('a frame program survives delivery as an inert source and only replaces its frame on explicit successful runs', async () => {
  const { page } = editor
  const row = (name: string) => id('layers-item').filter({ hasText: name }).first()
  const source = page.getByLabel('Frame source')
  const open = async (name: string) => {
    await row(name).click()
    await id('properties-tab-code').click()
    if (!(await source.isVisible())) await page.getByText('Frame program · Design JSX').click()
    await expect(source).toBeVisible()
  }
  await open('Basket')
  const run = page.getByRole('button', { name: 'Run and save' })
  const program =
    'const label = "Price " + Math.floor(Math.random() * 999999999)\nreturn <Frame name={label} w={320} h={240} fill="#556677" />'
  await source.fill(program)
  await run.click()
  await expect(page.getByText('Saved with frame')).toBeVisible()
  const label = (await row('Price ').innerText()).match(/Price \d+/)?.[0]
  if (!label) throw new Error('Missing generated frame')
  await id('properties-tab-design').click()
  const accept = (d: Dialog) => d.accept(d.type() === 'prompt' ? 'Prices.fig' : undefined)
  page.on('dialog', accept)
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('Meta+Shift+s')
  ])
  page.off('dialog', accept)
  await drop(await readFile(await file.path()), 'Reviewed.fig')
  await expect(page.getByRole('tab', { name: /Reviewed/, selected: true })).toBeVisible()
  await open(label)
  await expect(source).toHaveValue(program)
  await expect(row(label)).toBeVisible()
  await source.fill('return <Frame name={window.parent.document.title} />')
  await run.click()
  await expect(page.locator('details [role=status]').filter({ hasText: /window/ })).toBeVisible()
  await expect(row(label)).toBeVisible()
  await expect(row('Pay')).toBeVisible()
  await page.getByRole('button', { name: 'Reload source' }).click()
  await expect(source).toHaveValue(program)
  await page.getByRole('button', { name: 'Detach code' }).click()
  await expect(source).toHaveValue('')
  await expect(row(label)).toBeVisible()
})

test('a team font renders Cyrillic without an installed copy and disappears from a clean session after removal', async () => {
  const { page } = editor
  const family = 'Team · Проект'
  await teamTypeface(page, async (downloads, revoke) => {
    await page.route('https://**/*', (route) => route.abort())
    async function select() {
      await page.goto('/?test')
      await new CanvasHelper(page).waitForInit()
      await page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        if (!store) throw new Error('No editor')
        const layer = store.createShape('TEXT', 120, 120, 300, 54)
        store.updateNode(layer, { text: 'Заказ оплачен' })
        store.select([layer])
      })
      await id('font-picker-trigger').click()
      await page.getByRole('combobox', { name: /Search fonts/ }).fill('Проект')
    }
    await select()
    const option = id('font-picker-item').filter({ hasText: family })
    await option.click()
    await expect(id('font-picker-trigger')).toContainText(family)
    await expect
      .poll(() =>
        page.evaluate(
          (family) => [...document.fonts].some((f) => f.family === family && f.status === 'loaded'),
          family
        )
      )
      .toBe(true)
    expect(downloads()).toBe(1)
    await revoke()
    await select()
    await expect(option).toHaveCount(0)
    expect(
      await page.evaluate((family) => [...document.fonts].some((f) => f.family === family), family)
    ).toBe(false)
    expect(downloads()).toBe(1)
  })
})

test('a generated shader leaves the previous fill intact on error and a saved frame remains readable after reopening', async ({
  browserName
}) => {
  const { page } = editor
  await id('mode-prototype').click()
  const row = (name: string) => id('layers-item').filter({ hasText: name }).first()
  await row('Basket').click()
  const panel = id('paint-assistant')
  await panel.locator('summary').first().click()
  const shader = id('aurora')
  await shader.locator('summary').first().click()
  const input = shader.getByLabel('Aurora parameters')
  const preview = shader.getByText('Preview shader')
  const sample = {
    colorA: '#ff0000',
    colorB: '#00ff00',
    colorC: '#0000ff',
    balance: 42,
    waviness: 65
  }
  await input.fill(JSON.stringify({ ...sample, waviness: 121 }))
  await preview.click()
  await expect(shader.getByRole('alert')).toContainText('Fill unchanged')
  await expect(shader.getByText('Apply shader')).toHaveCount(0)
  await input.fill(JSON.stringify(sample))
  if (browserName === 'webkit')
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true })
    )
  await preview.click()
  if (browserName === 'webkit') {
    await expect(shader.getByRole('alert')).toContainText('Fill unchanged')
    await expect(shader.getByText('Apply shader')).toHaveCount(0)
    return
  }
  await expect(shader.getByAltText('Shader frame')).toBeVisible({ timeout: 15000 })
  await shader.getByText('Apply shader').click()
  await id('mode-design').click()
  const current = () =>
    page.evaluate(() => {
      const store = window.openPencil?.getStore?.()
      const node = store?.graph
        .getChildren(store.state.currentPageId)
        .find((n) => n.name === 'Basket')
      const key = node?.fills[0]?.imageHash
      return {
        key,
        images: [...(store?.graph.images.keys() ?? [])],
        bytes: key ? Array.from(store?.graph.images.get(key) ?? []) : [],
        saved: node?.pluginData.some((d) => d.value.includes('Aurora'))
      }
    })
  const before = await current()
  expect(before.saved).toBe(true)
  expect(before.bytes.length).toBeGreaterThan(100)
  const accept = (d: Dialog) => d.accept(d.type() === 'prompt' ? 'Shader.fig' : undefined)
  page.on('dialog', accept)
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('Meta+Shift+s')
  ])
  page.off('dialog', accept)
  const archive = await readFile(await file.path())
  const digest = (values: number[]) =>
    createHash('sha256').update(Uint8Array.from(values)).digest('hex')
  const assets = Object.entries(unzipSync(archive)).filter(([path]) => path.startsWith('images/'))
  expect(assets.map(([, data]) => digest([...data]))).toContain(digest(before.bytes))
  await drop(archive, 'Shader check.fig')
  await expect(page.getByRole('tab', { name: /Shader check/, selected: true })).toBeVisible()
  await expect(row('Basket')).toBeVisible()
  await expect
    .poll(async () => {
      const { key, images, bytes } = await current()
      return { key, images, length: bytes.length }
    })
    .toMatchObject({ length: before.bytes.length })
  const after = await current()
  expect(after.saved).toBe(true)
  expect(digest(after.bytes)).toBe(digest(before.bytes))
})

test('B106b · developer pins a native review card and design checks one field without changing the source', async () => {
  await id('mode-inspect').click()
  await inspect('Basket')
  const panel = id('inspect-widget')
  await panel.locator('summary').first().click()
  await panel.getByRole('button', { name: 'Add checklist in Design' }).click()
  const checks = editor.page.getByRole('group', { name: 'Property review' }).getByRole('checkbox')
  await checks.first().check()
  await expect(checks.first()).toBeChecked()
  await expect(checks.nth(1)).not.toBeChecked()
  await expect(id('layers-item').filter({ hasText: '✓ Review · Basket' }).first()).toBeVisible()
  await expect(id('layers-item').getByText('Basket', { exact: true }).first()).toBeVisible()
})

test('B121c · remove a spot locally, check neighbouring pixels, apply then undo on the original layer', async () => {
  const { page } = editor
  const { SceneGraph } = await import('@open-pencil/scene-graph')
  const { computeImageHash } = await import('@open-pencil/scene-graph/images')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  const { exportFigFile } = await import('@open-pencil/core/io/formats/fig')
  await initCodec()
  const bytes = Uint8Array.from(
    await page.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = c.height = 100
      const context = c.getContext('2d')
      if (!context) throw new Error('Canvas required')
      context.fillStyle = '#0044ff'
      context.fillRect(0, 0, 100, 100)
      context.fillStyle = '#ff0000'
      context.fillRect(49, 49, 2, 2)
      return Array.from(new Uint8Array(await (await fetch(c.toDataURL())).arrayBuffer()))
    })
  )
  const g = new SceneGraph()
  const hash = computeImageHash(bytes)
  g.images.set(hash, bytes)
  g.createNode('RECTANGLE', g.getPages()[0].id, {
    name: 'Blue sample',
    width: 100,
    height: 100,
    fills: [
      {
        type: 'IMAGE',
        imageHash: hash,
        visible: true,
        opacity: 1,
        color: { r: 1, g: 1, b: 1, a: 1 }
      }
    ]
  })
  await drop(await exportFigFile(g), 'Blue.fig')
  await id('layers-item').filter({ hasText: 'Blue sample' }).first().click()
  await id('mode-prototype').click()
  const paint = id('paint-assistant')
  await paint.locator('summary').first().click()
  const group = paint.getByTestId('media-branches')
  await group.locator('summary').click()
  await group.getByText('Branch from output').click()
  await group.getByLabel('Output', { exact: false }).first().selectOption('0')
  await group.getByText('Branch from output').click()
  await group.getByLabel('Channel 2').selectOption('saturation')
  await group.getByLabel('Amount 2').fill('-1')
  await group.getByText('Apply branch').click()
  await group.locator('summary').click()
  await group.locator('summary').click()
  await expect(group.getByLabel('Amount 2')).toHaveValue('-1')
  await expect(group.getByLabel('Input 2')).toHaveValue('0')
  await group.locator('summary').click()
  await page.keyboard.press('ControlOrMeta+z')
  const repair = paint.getByTestId('heal')
  const open = repair.getByText('Remove a spot')
  await open.click()
  const area = repair.locator('canvas')
  const pixel = (x: number) =>
    area.evaluate(
      (canvas, x) =>
        Array.from(
          (canvas as HTMLCanvasElement).getContext('2d')?.getImageData(x, x, 1, 1).data ?? []
        ),
      x
    )
  await expect(area).toBeVisible()
  expect(await pixel(50)).toEqual([255, 0, 0, 255])
  const uploads: string[] = []
  page.on('request', (req) => {
    if (
      ['POST', 'PUT', 'PATCH'].includes(req.method()) &&
      new URL(req.url()).origin !== new URL(page.url()).origin
    )
      uploads.push(new URL(req.url()).origin)
  })
  await area.click()
  await repair.getByText('Preview repair').click()
  expect(await pixel(50)).toEqual([0, 68, 255, 255])
  expect(await pixel(1)).toEqual([0, 68, 255, 255])
  await repair.getByText('Apply to this layer').click()
  const reload = repair.getByText('Load original')
  await reload.click()
  await expect(area).toBeVisible()
  expect(await pixel(50)).toEqual([0, 68, 255, 255])
  await page.keyboard.press('ControlOrMeta+z')
  await reload.click()
  await expect(area).toBeVisible()
  expect(await pixel(50)).toEqual([255, 0, 0, 255])
  expect(uploads).toEqual([])
})

test('B125c · create an inspector for QA, confirm its permissions, use after reopening and remove with no document edits', async () => {
  const panel = id('inspect-widget')
  const personal = id('custom-inspector')
  const open = async () => {
    await id('mode-inspect').click()
    await inspect('Basket')
    await panel.locator('summary').first().click()
    await personal.locator('summary').click()
  }
  await open()
  await personal.getByLabel('What to inspect?').fill('Width and opacity')
  await personal.getByText('Build offline').click()
  await personal.getByLabel('Inspector name').fill('QA')
  const install = personal.getByText('Install in this profile')
  await expect(install).toBeDisabled()
  await personal
    .getByRole('button', { name: /Allow reading selection only.*width, opacity/ })
    .click()
  await expect(install).toBeEnabled()
  await install.click()
  await id('mode-design').click()
  await open()
  await personal.getByText('Run QA').click()
  await expect(panel.getByLabel('JSON', { exact: true })).toHaveValue(/opacity/)
  await personal.getByText('Remove QA').click()
  await expect(personal.getByText('Run QA')).toHaveCount(0)
  await expect(panel.getByLabel('JSON', { exact: true })).toHaveValue('')
  await id('mode-design').click()
  await expect(id('layers-item').getByText('Basket', { exact: true }).first()).toBeVisible()
})

test('B115b · a speaker downloads a PPTX, returns a separate editable deck and sees saved notes only on the speaker copy', async () => {
  const { editableDeck } = await import('@/app/editor/handoff/outline')
  const { initCodec } = await import('@open-pencil/kiwi/fig/codec')
  await initCodec()
  await drop(
    await editableDeck([{ id: 'meeting', before: 'Launch', after: 'Launch' }], {
      notes: ['Internal cue']
    }),
    'Meeting.fig'
  )
  const panel = id('deck')
  for (const speaker of [false, true]) {
    const [download] = await Promise.all([
      editor.page.waitForEvent('download'),
      panel
        .getByText(speaker ? 'PPTX with saved notes' : 'PPTX without notes', { exact: true })
        .click()
    ])
    const input = panel.getByLabel('PPTX', { exact: true })
    if (!(await input.isVisible())) await panel.getByText('Import PPTX as a separate file').click()
    await input.setInputFiles({
      name: 'Meeting.pptx',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      buffer: await readFile(await download.path())
    })
    const [returned] = await Promise.all([
      editor.page.waitForEvent('download'),
      panel.getByText('Download .fig copy with notes').click()
    ])
    const { parseFigFile } = await import('@open-pencil/core/io/formats/fig')
    const { slideRows } = await import('@open-pencil/scene-graph/slides')
    const graph = await parseFigFile(Uint8Array.from(await readFile(await returned.path())).buffer)
    const slide = slideRows(graph, graph.getPages()[0].id)[0][0]
    expect(slide.slide?.notes).toBe(speaker ? 'Internal cue' : '')
    expect(graph.getChildren(slide.id).some((node) => node.text === 'Launch')).toBe(true)
  }
})

test('an analyst keeps local context when Jira changes or access expires before applying a refresh', async () => {
  const { page } = editor
  let summary = 'Original',
    revoked = false
  const address = 'https://tracker.example.org/rest/api/3/issue/PAY-42'
  await page.route('https://tracker.example.org/**', (route) => {
    const request = route.request()
    if (request.method() !== 'GET' || request.headers()['authorization'] !== 'Bearer local-test')
      return route.fulfill({ status: 403 })
    return revoked
      ? route.fulfill({ status: 403 })
      : route.fulfill({
          json: {
            key: 'PAY-42',
            fields: { summary, description: 'Change', assignee: 'secret@example.org' }
          }
        })
  })
  await id('mode-inspect').click()
  await inspect('Basket')
  const panel = id('requirements')
  await panel.locator('summary').first().click()
  const draft = panel.getByLabel('Requirements', { exact: true })
  await draft.fill('Notes')
  await panel.getByText('Link Jira or GitLab issue').click()
  await panel.getByLabel('API URL').fill(address)
  await panel.getByLabel('Bearer').fill('local-test')
  const refresh = panel.getByText('Compare with issue')
  const apply = panel.getByText('Update draft')
  await refresh.click()
  await apply.click()
  await expect(draft).toHaveValue('Notes\n\n# Original\nChange')
  await expect(panel).not.toContainText('secret@example.org')
  summary = 'Updated'
  await refresh.click()
  await expect(panel.locator('del')).toContainText('Original')
  await expect(panel.locator('ins')).toContainText('Updated')
  await apply.click()
  await expect(draft).toHaveValue('Notes\n\n# Updated\nChange')
  summary = 'Restricted'
  await refresh.click()
  await expect(apply).toBeVisible()
  revoked = true
  await apply.click()
  await expect(panel.getByText('Source changed or unavailable. Draft kept.')).toBeVisible()
  await expect(draft).toHaveValue('Notes\n\n# Updated\nChange')
  await expect(panel.getByLabel('Bearer')).toHaveValue('')
})

for (const vision of [false, true]) {
  test.describe(vision ? 'Vision' : 'Text only', () => {
    test.use({
      storageState: async ({ baseURL }, use) => {
        if (!baseURL) throw new Error('No editor URL')
        await use({
          cookies: [],
          origins: [{ origin: new URL(baseURL).origin, localStorage: localModel(vision) }]
        })
      }
    })
    test('F131 · review, cancel and send a table and image only to a compatible model', () =>
      approveMaterials(editor.page, vision))
  })
}
