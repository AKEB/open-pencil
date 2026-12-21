import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Dialog } from '@playwright/test'
import { uniq } from 'es-toolkit'
import { unzipSync } from 'fflate'

import { expect, test } from '#tests/e2e/fixtures'
import { setupHandoff } from '#tests/helpers/handoff'

// The bundled headless Chromium on macOS can expose navigator.gpu with no adapter.
// Use a software adapter for this isolated, locally generated shader only.
test.use({
  launchOptions: async ({ browserName, launchOptions }, use) => {
    if (browserName !== 'chromium') return use(launchOptions)
    await use({
      ...launchOptions,
      args: uniq([
        ...(launchOptions.args ?? []),
        '--enable-unsafe-swiftshader',
        '--enable-unsafe-webgpu',
        '--use-angle=swiftshader'
      ])
    })
  }
})
const { editor, id, drop } = setupHandoff()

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
  if (browserName === 'chromium') {
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'gpu', {
        configurable: true,
        value: {
          requestAdapter: async () => {
            throw new Error('Adapter lost')
          }
        }
      })
    )
    await preview.click()
    await expect(shader.getByRole('alert')).toContainText('Fill unchanged')
    await expect(shader.getByText('Apply shader')).toHaveCount(0)
    await page.evaluate(() => Reflect.deleteProperty(navigator, 'gpu'))
  }
  if (browserName === 'webkit')
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true })
    )
  await preview.click()
  if (browserName === 'webkit') {
    await expect(shader.getByRole('alert')).toContainText('Fill unchanged')
    await expect(shader.getByText('Apply shader')).toHaveCount(0)
    await shader.getByText('Preview static fill').click()
  }
  await expect(shader.getByAltText('Shader frame')).toBeVisible({ timeout: 15000 })
  await shader.getByText(browserName === 'webkit' ? 'Apply static fill' : 'Apply shader').click()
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
  expect(before.saved).toBe(browserName !== 'webkit')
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
  expect(after.saved).toBe(browserName !== 'webkit')
  expect(digest(after.bytes)).toBe(digest(before.bytes))
})
