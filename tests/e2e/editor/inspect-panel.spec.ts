import { expect, test } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'

test('Russian development tools fit the properties panel with a selected layer', async ({
  page
}) => {
  test.setTimeout(65000)
  await page.addInitScript(() => localStorage.setItem('open-pencil-locale', 'ru'))
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw Error('Editor missing')
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Карточка товара',
      width: 320,
      height: 240
    })
    store.graph.createNode('RECTANGLE', frame.id, { name: 'Фото товара', width: 200, height: 160 })
    store.select([frame.id])
  })
  await page.getByTestId('mode-inspect').click()
  const panel = page.getByTestId('dev-inspect')
  await expect(page.getByTestId('properties-tab-design')).toHaveText('Свойства')
  await expect(panel.getByTestId('handoff-css')).toBeVisible()
  await panel.getByTestId('native-code').locator('summary').click()
  await panel.getByLabel('Платформа').selectOption('Flutter')
  await panel.getByTestId('requirements').locator('summary').first().click()
  for (const dx of [0, 135, -200]) {
    if (dx) {
      const handle = await page.getByTestId('right-splitter-handle').boundingBox()
      if (!handle) throw Error('Missing splitter')
      await page.mouse.move(handle.x + handle.width / 2, 250)
      await page.mouse.down()
      await page.mouse.move(handle.x + handle.width / 2 + dx, 250, { steps: 10 })
      await page.mouse.up()
    }
    expect.soft(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
  }
  await expect(panel.getByLabel('Платформа')).toHaveValue('Flutter')
  await panel.getByTestId('handoff-child').selectOption({ label: 'Фото товара' })
  await expect(panel.locator('strong').filter({ hasText: 'Фото товара' })).toBeVisible()
})
