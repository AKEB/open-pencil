import { expect, test } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'

test('without a published design system a designer installs a local checkout kit and builds an editable screen', async ({
  page
}) => {
  const canvas = new CanvasHelper(page)
  await page.goto('/?test')
  await canvas.waitForInit()
  await page.getByTestId('left-panel-assets-tab').click()
  const manage = page.getByRole('button', { name: 'Manage libraries' })
  await manage.click()
  const modal = page.getByTestId('asset-libraries-dialog')
  const add = modal.getByTestId('add-checkout-kit')
  await add.click({ timeout: 10000 })
  await expect(add).toHaveCount(0)
  await expect(modal.getByText('Checkout UI', { exact: true })).toBeVisible()
  await expect(modal.getByRole('button', { name: 'Disable library' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'List view' }).click({ timeout: 8000 })
  for (const name of ['Primary button', 'Text field', 'Order card']) {
    await page
      .getByTestId('asset-item')
      .filter({ hasText: name })
      .getByTestId('asset-insert')
      .click({ timeout: 8000 })
  }
  await expect
    .poll(() =>
      page.evaluate(() => {
        const store = window.openPencil?.getStore?.()
        if (!store) return []
        const graph = store.graph
        return graph
          .getChildren(store.state.currentPageId)
          .filter((item) => item.type === 'INSTANCE')
          .flatMap((item) => graph.getChildren(item.id).map((child) => child.text))
      })
    )
    .toEqual(expect.arrayContaining(['Pay now', 'Delivery address', 'Your order']))
  await manage.click()
  await expect(add).toHaveCount(0)
  await expect(modal.getByTestId('add-inbox-kit')).toBeVisible()
})
