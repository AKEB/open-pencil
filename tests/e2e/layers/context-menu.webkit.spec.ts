import { expect, test, useEditorSetup } from '#tests/e2e/fixtures'

const editor = useEditorSetup()
test('layer menu has visible commands and inspect allows editors to rename', async () => {
  const { page } = editor
  const id = await page.evaluate(() => {
    const e = window.openPencil?.getStore?.()
    if (!e) throw new Error('Editor missing')
    const rect = e.graph.createNode('RECTANGLE', e.state.currentPageId, {
      name: 'Rectangle 3',
      width: 247,
      height: 68
    })
    e.graph.createNode('RECTANGLE', e.state.currentPageId, {
      name: 'Other',
      y: 120,
      width: 247,
      height: 68
    })
    e.select([rect.id])
    e.zoomToFit()
    return rect.id
  })
  const row = page.locator('[data-node-id="' + id + '"]').first()
  const menu = page.getByRole('menu').last()
  const input = page.getByTestId('layers-item-input')
  await row.click({ button: 'right' })
  await expect(menu).toBeVisible()
  await expect
    .poll(async () => (await menu.boundingBox())?.height ?? 0, { timeout: 3500 })
    .toBeGreaterThan(40)
  await page.keyboard.press('Escape')
  await page.getByTestId('mode-inspect').click()
  await row.click({ button: 'right' })
  await expect(menu).toBeVisible()
  await expect
    .poll(async () => (await menu.boundingBox())?.height ?? 0, { timeout: 3500 })
    .toBeGreaterThan(40)
  await expect(page.getByTestId('context-copy')).toBeVisible({ timeout: 3500 })
  await page.keyboard.press('Escape')
  await row.dblclick()
  await input.fill('Cancelled')
  await input.press('Escape')
  await expect(row).toContainText('Rectangle 3')
  expect(await page.evaluate(() => window.openPencil?.getStore?.().state.canvasView.id)).toBe(
    'inspect'
  )
  await row.dblclick()
  await input.fill('Renamed')
  await page
    .locator('[data-node-id]')
    .filter({ hasText: 'Other' })
    .first()
    .click({ button: 'right' })
  await expect(menu).toBeVisible()
  await expect
    .poll(async () => (await menu.boundingBox())?.height ?? 0, { timeout: 3500 })
    .toBeGreaterThan(40)
  await expect(page.getByTestId('context-copy')).toBeVisible({ timeout: 3500 })
  await page.keyboard.press('Escape')
  await expect(row).toContainText('Renamed', { timeout: 3500 })
  await expect(input).toHaveCount(0)
  await page.getByTestId('mode-inspect').click()
  await row.click({ button: 'right' })
  await expect(page.getByTestId('context-cut')).toHaveCount(0)
  await page.getByTestId('layer-menu-rename').click()
  await expect(input).toBeFocused()
  await input.fill('From menu')
  await input.press('Enter')
  await expect(row).toContainText('From menu')
  await expect(input).toHaveCount(0)
  await page.evaluate(() => window.openPencil?.getStore?.().setReadOnly(true))
  await row.click({ button: 'right' })
  await expect(page.getByTestId('context-copy')).toBeVisible()
  await expect(page.getByTestId('layer-menu-rename')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await row.dblclick()
  await expect(input).toHaveCount(0)
  editor.canvas.assertNoErrors()
})
