import type { Page, Route } from '@playwright/test'

import { expect } from '#tests/e2e/fixtures'
export async function consultation(page: Page) {
  // Captured from the synthetic Qwen3 appointment run. No external service needed.
  const form = {
    title: 'Consultation Booking',
    fields: ['Visitor', 'Date'],
    dateField: 'Date',
    button: 'Next',
    confirmation: { title: 'Review', button: 'Confirm', receipt: 'Booked' }
  }
  await page.getByTestId('mode-prototype').click()
  const panel = page.getByTestId('order-form')
  await panel.locator(':scope > summary').click()
  if (process.env.VITE_MGLABS_AI_LOCAL_ONLY === 'on') await cancelBeforeGeneration(page)
  await panel.getByLabel('Open plan').setInputFiles({
    name: 'consultation.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(form))
  })
  await expect(panel.getByLabel('Calendar field')).toHaveValue('Date')
  const preview = panel.locator('form')
  const visitor = preview.getByLabel('Visitor'),
    day = preview.getByLabel('Date')
  await visitor.fill('Ada')
  const proceed = preview.getByRole('button', { name: 'Next' })
  await proceed.click()
  await expect(preview.locator('input:invalid')).toHaveCount(1)
  await expect(preview.getByText('Review', { exact: true })).toHaveCount(0)
  await day.fill('2028-02-29')
  await proceed.click()
  await expect(day).toHaveJSProperty('readOnly', true)
  await preview.getByRole('button', { name: 'Edit answers' }).click()
  await day.fill('2028-03-01')
  await proceed.click()
  await expect(visitor).toHaveValue('Ada')
  await expect(day).toHaveValue('2028-03-01')
  await preview.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(preview.locator('output')).toHaveText('Booked')
  await expect(preview.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)
}

async function cancelBeforeGeneration(page: Page) {
  const panel = page.getByTestId('order-form')
  const layerVersion = () =>
    page.evaluate(() => window.openPencil?.getStore?.()?.state.sceneVersion)
  const before = await layerVersion()
  const title = panel.getByLabel('Title', { exact: true })
  const previousTitle = await title.inputValue()
  const calls: string[] = []
  const pattern = '**/*'
  const observe = async (route: Route) => {
    const req = route.request()
    if (req.method() === 'POST' || req.postData()?.includes('Consultation private draft')) {
      calls.push(req.url())
      await route.abort()
      return
    }
    await route.continue()
  }
  await page.route(pattern, observe)
  try {
    await panel.getByPlaceholder('Local model request').fill('Consultation private draft')
    const preview = panel.getByText('Review structure before generation')
    await preview.click()
    const structure = panel.getByLabel('Form structure')
    await structure.fill('{"title":""}')
    await panel.getByText('Confirm and generate plan').click()
    await expect(panel.getByText('Check model and response format')).toBeVisible()
    await structure.fill(
      JSON.stringify({
        title: 'Appointment',
        fields: ['Name', 'Date'],
        dateField: 'Date',
        button: 'Reserve'
      })
    )
    await panel.getByText('Cancel generation').click()
    await expect(structure).toHaveCount(0)
    await expect(preview).toBeVisible()
    await expect(title).toHaveValue(previousTitle)
    expect(await layerVersion()).toBe(before)
    expect(calls).toEqual([])
  } finally {
    await page.unroute(pattern, observe)
  }
}
