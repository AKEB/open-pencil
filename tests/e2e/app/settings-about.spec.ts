import { readFile } from 'node:fs/promises'

import { expect, test } from '#tests/e2e/fixtures'

test('General shows the running build, copies its details and checks the web deployment', async ({
  page,
  context
}) => {
  test.setTimeout(65000)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => localStorage.setItem('open-pencil-locale', 'ru'))
  await page.goto('/?recent-files')
  await page.getByTestId('home-settings').click()
  const about = page.getByTestId('settings-about')
  await expect(about).toContainText('О приложении')
  const version = page.getByTestId('settings-version')
  const values = await about.locator('bdi').allTextContents()
  expect(values).toHaveLength(4)
  expect(values[1]).toMatch(/^\d+\.\d+\.\d+/)
  expect(values[2]).toMatch(/^([a-f0-9]{8}|\d{4}-\d{2}-\d{2}T)/)
  expect(values[3]).toContain('Chrome')
  await expect(version).toContainText(values[1])
  await about.getByRole('button', { name: 'Скопировать информацию' }).click()
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(
      ['Приложение', 'Версия', 'Сборка', 'Платформа']
        .map((label, i) => label + ': ' + values[i])
        .join('\n')
    )
  const check = about.getByTestId('settings-check-updates')
  await check.click()
  await expect(about.getByRole('status')).toContainText('до последней версии')
  await page.route('**/app-build.json', (route) =>
    route.fulfill({ json: { version: values[1], build: 'different' } })
  )
  await check.click()
  await expect(about.getByRole('status')).toContainText('Новая версия')
  await page.route('**/app-build.json', (route) => route.fulfill({ status: 503 }))
  await check.click()
  await expect(about.getByRole('status')).toContainText('Не удалось проверить')
  await expect(about.getByRole('status')).toBeInViewport()
  await page.getByTestId('settings-section-editor').click()
  await expect(version).toBeInViewport()
})

test('The corporate downloads page compares the installed release numerically', async ({
  page
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'language', { value: 'en-US' }))
  const html = (await readFile('mglabs/downloads/index.html', 'utf8')).replaceAll(
    '{{version}}',
    '0.10.0'
  )
  await page.route('**/downloads?*', (route) =>
    route.fulfill({ contentType: 'text/html', body: html })
  )
  for (const installed of ['0.9.9', '0.10.0', '1.0.0']) {
    await page.goto('/downloads?installed=' + installed)
    await expect(page.locator('#update-status')).toContainText(
      installed === '0.9.9' ? 'Update to 0.10.0 is available' : 'No newer version'
    )
  }
})
