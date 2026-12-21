import { readFile } from 'node:fs/promises'

import type { Dialog } from '@playwright/test'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'
import { setupHandoff } from '#tests/helpers/handoff'

const { editor, id, drop } = setupHandoff()

test('T064 · a typesetter can reopen an order number and change its OpenType settings independently', async () => {
  const { page } = editor
  await id('mode-design').click()
  await page.keyboard.press('t')
  await expect(page.getByRole('button', { name: 'Text', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await new CanvasHelper(page).waitForRender()
  await id('canvas-element')
    .first()
    .click({ position: { x: 170, y: 125 } })
  await expect(page.locator('textarea[aria-hidden="true"]').first()).toBeFocused()
  await page.keyboard.insertText('Order 0020')
  await page.keyboard.press('Escape')
  const title = id('layers-item')
    .filter({ hasText: /Order 0020|^Text$/ })
    .first()
  await title.click()
  const toggle = (name: string) =>
    page.locator('[data-property="font-feature-' + name + '"]').first()
  const tags = ['zero', 'ordn', 'dlig', 'hlig']
  for (const tag of tags) {
    await expect(toggle(tag)).toHaveAttribute('aria-checked', 'false')
    await toggle(tag).click()
    await expect(toggle(tag)).toHaveAttribute('aria-checked', 'true')
  }
  const accept = (d: Dialog) => d.accept(d.type() === 'prompt' ? 'Order.fig' : undefined)
  page.on('dialog', accept)
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('ControlOrMeta+Shift+s')
  ])
  page.off('dialog', accept)
  const old = await page.evaluateHandle(() => window.openPencil?.getStore?.()?.graph)
  await drop(await readFile(await file.path()), 'Typeset.fig')
  await page.waitForFunction(
    (graph) =>
      !!window.openPencil?.getStore?.()?.graph && window.openPencil.getStore().graph !== graph,
    old
  )
  await old.dispose()
  await title.click()
  for (const tag of tags) await expect(toggle(tag)).toHaveAttribute('aria-checked', 'true')
  await toggle('zero').click()
  await expect(toggle('zero')).toHaveAttribute('aria-checked', 'false')
  await expect(toggle('dlig')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(toggle('zero')).toHaveAttribute('aria-checked', 'true')
})
