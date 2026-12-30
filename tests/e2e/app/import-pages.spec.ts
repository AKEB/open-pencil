import { expect, test } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'
import { testPath } from '#tests/helpers/paths'

test('drop a multipage FIG, cancel, then import just the second page', async ({ page }) => {
  test.setTimeout(65000)
  await page.addInitScript(() => localStorage.setItem('open-pencil-locale', 'ru'))
  await page.route('**/__fixtures/slots.fig', (route) =>
    route.fulfill({ path: testPath('fixtures', 'slots.fig') })
  )
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  const drop = () =>
    page.evaluate(async () => {
      const response = await fetch('/__fixtures/slots.fig')
      const transfer = new DataTransfer()
      transfer.items.add(new File([await response.blob()], 'slots.fig'))
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer }))
    })
  const picker = page.getByTestId('fig-page-picker')
  const confirm = picker.getByTestId('fig-import-confirm')
  const tab = page.locator('[data-slot="tab-item"]').filter({ hasText: 'slots' })
  await drop()
  await expect(confirm).toBeVisible({ timeout: 20000 })
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(tab).toHaveCount(0)
  await drop()
  await picker.getByText('Снять выделение').click()
  await expect(confirm).toBeDisabled()
  await picker.getByText('Slots fixture').click()
  await expect(picker.getByRole('checkbox', { name: 'Slots fixture' })).toBeChecked()
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(picker).toHaveCount(0)
  await expect(tab).toBeVisible({ timeout: 20000 })
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.openPencil
          ?.getStore?.()
          ?.graph.getPages()
          .map((p) => p.name)
      )
    )
    .toEqual(['Slots fixture'])
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = window.openPencil?.getStore?.()
        return s?.hasUnsavedChanges() && s.graph.getChildren(s.state.currentPageId).length > 0
      })
    )
    .toBe(true)
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('No editor')
    const layer = store.graph.getChildren(store.state.currentPageId)[0]
    store.graph.updateNode(layer.id, { name: 'Saved slot' })
  })
  await tab.hover()
  await tab.getByTestId('tabbar-close').click()
  await expect(tab).toHaveCount(0)
  await page.getByTestId('tabbar-tab').first().click()
  const draft = page
    .getByTestId('home-recovery')
    .locator('[data-slot="document-entry"] [data-slot="trigger"]')
    .first()
  await draft.click({ timeout: 10000 })
  await expect
    .poll(() =>
      page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        return store?.graph.getChildren(store.state.currentPageId)[0]?.name
      })
    )
    .toBe('Saved slot')
})

test('search and select from a large archive without reading the whole original', async ({
  page
}) => {
  test.setTimeout(90000)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showOpenFilePicker', { value: undefined })
    const original = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      if (this.name === 'material3.fig' && this.size > 50000000) throw Error('Full archive read')
      return original.call(this)
    }
  })
  await page.goto('/?recent-files')
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('home-open-file').click()
  await (await chooser).setFiles(testPath('fixtures', 'material3.fig'))
  const dialog = page.getByTestId('fig-page-picker')
  const search = dialog.locator('input[type=search]')
  await expect(search).toBeVisible({ timeout: 30000 })
  await dialog.getByText('Deselect all').click()
  await search.fill('table of cont')
  await expect(dialog.getByRole('checkbox')).toHaveCount(1)
  await dialog.getByRole('checkbox').click()
  await search.fill('')
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1)
  await dialog.getByTestId('fig-import-confirm').click()
  await expect(page.getByTestId('pages-item')).toHaveText(['Table of contents'], { timeout: 30000 })
})
