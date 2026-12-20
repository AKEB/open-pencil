import type { Page } from '@playwright/test'
import { toUint8Array } from 'js-base64'

import { expect } from '#tests/e2e/fixtures'
import { freshInstallModelSettings } from '#tests/helpers/ai/settings'

export function localModel(vision: boolean) {
  const settings = freshInstallModelSettings()
  settings.models[0].customModelID = 'synthetic-reader'
  settings.models[0].modelID = 'synthetic-reader'
  settings.connections[0].customBaseURL = 'http://127.0.0.1:29102/v1'
  if (vision) settings.models[0].capabilities.push('vision')
  return [
    { name: 'open-pencil:ai-model-settings', value: JSON.stringify(settings) },
    { name: 'open-pencil:ai-key:openai-compatible', value: 'test-only' }
  ]
}
export async function approveMaterials(page: Page, vision: boolean) {
  const enabled =
    process.env.VITE_MGLABS_AI_LOCAL_ONLY === 'on' &&
    process.env.VITE_MGLABS_AI_ALLOW_MEDIA === 'on'
  const panel = page.getByTestId('order-form')
  const open = async () => {
    await page.getByTestId('mode-prototype').click()
    await panel.locator(':scope > summary').click()
  }
  const files = panel.getByLabel('Files for local model')
  if (!enabled) {
    await open()
    await expect(files).toHaveCount(0)
    return
  }
  const calls: string[] = []
  const answer = { title: 'Tickets', fields: ['Guest'], button: 'Book' }
  await page.route('http://127.0.0.1:29102/**', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 })
    calls.push(route.request().postData() ?? '')
    return route.fulfill({
      json: {
        id: 'local',
        model: 'synthetic-reader',
        created: 1,
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: { role: 'assistant', content: JSON.stringify(answer) }
          }
        ]
      }
    })
  })
  await open()
  const sheet = {
    name: 'private.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('field,type\nGuest,text')
  }
  const image = {
    name: 'private.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      toUint8Array(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
      )
    )
  }
  const review = panel.getByText('Review structure before generation')
  const submit = panel.getByText('Confirm and generate plan')
  const attach = async () => {
    await panel.getByPlaceholder('Local model request').fill('Ticket order')
    await files.setInputFiles([sheet, image])
    await expect(panel.getByText(/Guest,text/)).toBeVisible()
    await expect(panel.getByAltText('Image for model')).toBeVisible()
    await review.click()
  }
  await attach()
  await panel.getByText('Cancel generation').click()
  await expect(panel.getByAltText('Image for model')).toHaveCount(0)
  for (const buffer of [Buffer.alloc(16385, 65), Buffer.from('https://example.org/file')]) {
    await files.setInputFiles([{ ...sheet, buffer }, image])
    await expect(panel.getByText(/No files sent/)).toBeVisible()
    await expect(review).toBeDisabled()
  }
  await attach()
  if (!vision) {
    await submit.click()
    await expect(panel.getByText('Check model and response format')).toBeVisible()
    expect(calls).toHaveLength(0)
    return
  }
  expect(calls).toHaveLength(0)
  await submit.click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0]).toContain('Guest,text')
  expect(calls[0]).toContain('data:image/png;base64,')
  expect(calls[0]).not.toContain('private.')
  await panel.getByText('Replace draft').click()
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Tickets')
  await expect(panel.getByLabel('Fields, one per line')).toHaveValue('Guest')
  await expect(panel.getByAltText('Image for model')).toHaveCount(0)
}
