import { readFile } from 'node:fs/promises'

import { expect, test } from '#tests/e2e/fixtures'
import { setupHandoff } from '#tests/helpers/handoff'
import { demoDeck } from '#tests/helpers/slide-demo'
const { editor, id, drop } = setupHandoff()
test('B146 · without network a linked demo reaches the receipt and returns to the same slide', async ({
  browser
}) => {
  const { page } = editor
  await drop(await demoDeck(false), 'Linked.fig')
  const deck = id('deck')
  await deck.getByText('Speaker notes', { exact: true }).click()
  await deck.getByLabel('Linked flow').selectOption({ label: 'Checkout' })
  await deck.getByLabel('Include linked demos', { exact: false }).check()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    deck.getByText('Download offline slides without notes').click()
  ])
  const offline = await browser.newPage({ offline: true })
  try {
    const html = await readFile(await download.path(), 'utf8')
    expect(html).not.toContain('Speaker confidential')
    await offline.setContent(html)
    await offline.getByText('Run demo').click()
    const demo = offline.frameLocator('iframe')
    await demo.locator('main:visible button').first().click()
    await expect(demo.locator('main').nth(1)).toBeVisible()
    await offline.getByText('Return').click()
    await expect(offline.locator('output')).toHaveText('1 / 2')
    await offline.getByText('Next').click()
    await expect(offline.getByText('Run demo')).toBeHidden()
    const reopened = await browser.newPage({ offline: true })
    try {
      await reopened.setContent(html)
      await expect(reopened.locator('output')).toHaveText('1 / 2')
      await expect(reopened.getByText('Run demo')).toBeVisible()
    } finally {
      await reopened.close()
    }
  } finally {
    await offline.close()
  }
})
