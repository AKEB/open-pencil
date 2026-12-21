import { expect, test } from '#tests/e2e/fixtures'
import { setupHandoff } from '#tests/helpers/handoff'
import { localModel } from '#tests/helpers/model-material'

const { editor, id } = setupHandoff()
test.use({
  storageState: async ({ baseURL }, use) => {
    if (!baseURL) throw new Error('No editor URL')
    await use({
      cookies: [],
      origins: [{ origin: new URL(baseURL).origin, localStorage: localModel(false) }]
    })
  }
})
test('F040 F043 · a booking draft must only include reviewed content and must be reviewed again after a change', async () => {
  const { page } = editor
  const calls: string[] = []
  await page.route('http://127.0.0.1:29102/**', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 })
    calls.push(route.request().postData() ?? '')
    const response = { title: 'Review appointment', fields: ['Date', 'Time'], button: 'Confirm' }
    await route.fulfill({
      json: {
        id: 'local',
        model: 'synthetic-reader',
        created: 1,
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: { role: 'assistant', content: JSON.stringify(response) }
          }
        ]
      }
    })
  })
  const label = await page.evaluate(() => {
    const s = window.openPencil?.getStore?.()
    if (!s) throw new Error('No editor')
    const screen = s.graph.createNode('FRAME', s.state.currentPageId, {
      name: 'Private developer note',
      width: 320,
      height: 240
    })
    s.graph.createNode('TEXT', screen.id, { visible: false, text: 'Secret customer' })
    const field = s.graph.createNode('TEXT', screen.id, {
      name: 'Internal name',
      text: 'Arrival date'
    })
    s.select([screen.id])
    return field.id
  })
  await id('mode-prototype').click()
  const panel = id('order-form')
  await panel.locator(':scope > summary').click()
  const prompt = panel.getByPlaceholder('Local model request')
  if (process.env.VITE_MGLABS_AI_LOCAL_ONLY !== 'on') {
    await expect(prompt).toHaveCount(0)
    return
  }
  await prompt.fill('Build an appointment form')
  const review = async () => {
    await panel.getByText('Preview selected screen').click()
    await panel.getByText('Review structure before generation').click()
  }
  const confirm = panel.getByText('Confirm and generate plan')
  const change = async (text: string) =>
    page.evaluate(
      ({ label, text }) => {
        const s = window.openPencil?.getStore?.()
        if (!s) throw new Error('No editor')
        s.graph.updateNode(label, { text })
      },
      { label, text }
    )
  const draft = panel.getByLabel('Title', { exact: true })
  const original = await draft.inputValue()
  await review()
  await change('Reservation date')
  await confirm.click()
  await expect(panel.getByText('Check model and response format')).toBeVisible()
  expect(calls).toHaveLength(0)
  await panel.getByText('Cancel generation').click()
  await review()
  await confirm.click()
  const result = panel.getByLabel('Edit generated plan')
  await expect(result).toBeVisible()
  expect(calls).toHaveLength(1)
  expect(calls[0]).toContain('Reservation date')
  expect(calls[0]).not.toMatch(/Private developer note|Secret customer|Internal name|Arrival date/)
  await expect(draft).toHaveValue(original)
  await change('New time')
  await panel.getByText('Replace draft').click()
  await expect(panel.getByText('Check model and response format')).toBeVisible()
  await expect(draft).toHaveValue(original)
  await panel.getByText('Discard plan').click()
  await review()
  await confirm.click()
  await expect(result).toBeVisible()
  await result.fill(
    JSON.stringify({ title: 'Approved appointment', fields: ['New time'], button: 'Reserve' })
  )
  await panel.getByText('Replace draft').click()
  await expect(draft).toHaveValue('Approved appointment')
  expect(calls).toHaveLength(2)
  expect(calls[1]).toContain('New time')
})
