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
  const card = async (color: string) =>
    Buffer.from(
      toUint8Array(
        await page.evaluate((fill) => {
          const canvas = document.createElement('canvas')
          canvas.width = 48
          canvas.height = 24
          const ctx = canvas.getContext('2d')
          if (!ctx) throw new Error('No canvas')
          ctx.fillStyle = fill
          ctx.fillRect(0, 0, 48, 24)
          return canvas.toDataURL().split(',')[1]
        }, color)
      )
    )
  await page.route('http://127.0.0.1:29102/**', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 })
    const data = route.request().postData() ?? ''
    calls.push(data)
    const picture = data.match(/data:image\/png;base64,[\w+/=]+/)?.[0]
    if (!picture) return route.abort()
    const delivery = await page.evaluate(async (url) => {
      const img = new Image()
      img.src = url
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')
      if (!ctx) throw new Error('No canvas')
      ctx.drawImage(img, 0, 0)
      const [r, , b] = ctx.getImageData(24, 12, 1, 1).data
      return r > b
    }, picture)
    const answer = delivery
      ? { title: 'Delivery', fields: ['Guest', 'Address'], button: 'Send' }
      : { title: 'Tickets', fields: ['Guest'], button: 'Book' }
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
    buffer: await card('blue')
  }
  const review = panel.getByText('Review structure before generation')
  const submit = panel.getByText('Confirm and generate plan')
  const attach = async () => {
    await panel.getByPlaceholder('Local model request').fill('Use card and table')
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
  image.buffer = await card('red')
  await attach()
  await submit.click()
  await panel.getByText('Replace draft').click()
  expect(calls).toHaveLength(2)
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Delivery')
  await expect(panel.getByLabel('Fields, one per line')).toHaveValue('Guest\nAddress')
}
