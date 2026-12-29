import { expect, test } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'

test('Russian prototype settings fit the resized properties panel', async ({ page }) => {
  test.setTimeout(65000)
  await page.addInitScript(() => localStorage.setItem('open-pencil-locale', 'ru'))
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('Editor missing')
    const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Старт',
      width: 320,
      height: 320
    })
    store.graph.createNode('FRAME', store.state.currentPageId, {
      name: 'Каталог',
      x: 400,
      width: 320,
      height: 320
    })
    store.select([frame.id])
  })
  const tab = page.getByTestId('mode-prototype')
  await expect(tab).toHaveText('Прототип')
  await tab.click()
  const panel = page.getByTestId('prototype-panel')
  await panel.getByTestId('prototype-add-rule').click()
  const motion = panel.getByTestId('prototype-motion')
  await motion.selectOption({ label: 'Сдвиг' })
  await panel.getByLabel('Плавность', { exact: true }).selectOption({ label: 'Замедление' })
  const overlay = panel.getByText('Параметры окна', { exact: true })
  await overlay.click()
  await panel.getByLabel('Положение окна').selectOption({ label: 'Вручную' })
  const form = panel.getByTestId('order-form')
  await form.locator(':scope > summary').click()
  await form.getByTestId('saved-templates').locator('summary').click()
  for (const dx of [0, -112, 175]) {
    if (dx) {
      const b = await page.getByTestId('right-splitter-handle').boundingBox()
      if (!b) throw Error('Missing splitter')
      await page.mouse.move(b.x + b.width / 2, 250)
      await page.mouse.down()
      await page.mouse.move(b.x + b.width / 2 + dx, 250, { steps: 12 })
      await page.mouse.up()
    }
    expect.soft(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
    const template = await form.getByText('Шаблон каталога с корзиной').boundingBox()
    const products = await form.locator('label').first().boundingBox()
    if (!template || !products) throw Error('Missing product controls')
    expect(products.y).toBeGreaterThan(template.y + template.height)
    await expect(form.getByLabel('Имя шаблона')).toBeVisible()
  }
  await expect(motion).toHaveValue('SLIDE')
  await expect(panel.getByLabel('Плавность', { exact: true })).toHaveValue('OUT_CUBIC')
  await expect(panel.getByLabel('Положение окна')).toHaveValue('MANUAL')
})
