import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { chromium, webkit } from '@playwright/test'

import { forms } from '../forms.mjs'
import { studio, localPlan } from '../mobile.mjs'
const prompt =
  'Create a consultation booking form. Exactly two fields Visitor and Date. Use Date for dateField. Review before confirmation, receipt Booked.'
const generated = await localPlan(prompt)
assert.deepEqual(generated.fields, ['Visitor', 'Date'])
const shopPrompt =
  'Create a product catalog with exactly two products Coffee and Tea in that order. Use fields Items, Name in that order. Confirmation receipt must be Purchased. Keep the example structure.'
const shop = await localPlan(shopPrompt)
assert.deepEqual(shop.products, ['Coffee', 'Tea'])
assert.deepEqual(shop.fields, ['Items', 'Name'])
for (const engine of [chromium, webkit]) {
  const dir = mkdtempSync(join(tmpdir(), 'pilot-mobile-'))
  const file = join(dir, 'release.json')
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  const author = crypto.randomUUID(),
    reader = crypto.randomUUID()
  const original = {
    config: {
      mode: 'published',
      project: 'studio',
      release: 'first',
      acceptOrders: true,
      enabled: true
    },
    plan: { title: 'Original', button: 'Send', fields: ['Question'] }
  }
  writeFileSync(file, JSON.stringify(original))
  const listen = () =>
    Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('', { status: 503 }) })
  const edit = listen(),
    site = listen()
  const service = forms(join(dir, 'orders.sqlite'), read, reader, site.url.origin)
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    edit.reload({
      fetch: studio(
        file,
        edit.url.origin,
        () => author,
        async (text) => {
          if (text === shopPrompt) return shop
          assert.equal(text, prompt)
          return generated
        }
      )
    })
    site.reload({ fetch: service.fetch })
    const ctx = await browser.newContext({
      httpCredentials: { username: 'author', password: author },
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 760 }
    })
    const writer = await ctx.newPage(),
      stale = await ctx.newPage()
    const visitor = await browser.newPage({
      httpCredentials: { username: 'pilot', password: reader }
    })
    visitor.setDefaultTimeout(8000)
    ctx.setDefaultTimeout(8000)
    await stale.goto(edit.url.href)
    await writer.goto(edit.url.href)
    await visitor.goto(site.url.href)
    const headline = () => visitor.locator('h1').innerText()
    assert.equal(await headline(), 'Original')
    await writer.getByLabel('Задача для локальной модели').fill(prompt)
    await writer.getByText('Создать черновик').tap()
    await writer.getByText('Черновик не опубликован').waitFor()
    const area = writer.getByLabel('План формы')
    const plan = JSON.parse(await area.inputValue())
    assert.deepEqual(plan.fields, generated.fields)
    await writer.setViewportSize({ width: 760, height: 350 })
    await area.fill(JSON.stringify({ ...plan, title: 'Запись на 15 мая' }))
    await writer.setViewportSize({ width: 320, height: 360 })
    await writer.getByText('Проверить перед публикацией').tap()
    await writer.getByText('Исправить план').tap()
    assert.equal(JSON.parse(await area.inputValue()).title, 'Запись на 15 мая')
    await writer.getByText('Проверить перед публикацией').tap()
    await writer.getByText('Подтвердить публикацию').waitFor()
    assert.deepEqual(read(), original)
    await writer.getByText('Подтвердить публикацию').tap()
    await writer.getByText('Опубликовано').waitFor()
    assert.notEqual(read().config.release, 'first')
    const conflict = stale.waitForResponse((r) => r.url().endsWith('/review'))
    await stale.getByText('Проверить перед публикацией').tap()
    assert.equal((await conflict).status(), 409)
    await visitor.reload()
    assert.equal(await headline(), 'Запись на 15 мая')
    await visitor.getByLabel('Visitor').fill('Ada')
    await visitor.getByLabel('Date').fill('2027-05-15')
    const post = async () => {
      const response = visitor.waitForResponse((r) => r.url().includes('/orders/'))
      await visitor.locator('button').click()
      assert.equal((await response).status(), 200)
    }
    await post()
    assert.equal(await visitor.locator('input[readonly][name="f0"]').inputValue(), 'Ada')
    await post()
    await visitor.getByText(generated.confirmation.receipt).waitFor()
    await writer.goto(edit.url.href)
    await writer.getByLabel('Задача для локальной модели').fill(shopPrompt)
    await writer.getByText('Создать черновик').tap()
    await writer.getByText('Черновик не опубликован').waitFor()
    const draft = JSON.parse(await area.inputValue())
    assert.deepEqual(draft.products, ['Coffee', 'Tea'])
    await area.fill(JSON.stringify({ ...draft, title: 'Кафе' }))
    await writer.getByText('Проверить перед публикацией').tap()
    await writer.getByText('Подтвердить публикацию').tap()
    await writer.getByText('Опубликовано').waitFor()
    await visitor.goto(site.url.href)
    assert.equal(await headline(), 'Кафе')
    await visitor.getByRole('searchbox').fill('tea')
    await visitor.getByRole('button', { name: 'Search' }).click()
    assert.equal(await visitor.getByText('Add Coffee').count(), 0)
    await visitor.getByText('Add Tea').click()
    await visitor.getByText('Cart (1)').click()
    await visitor.getByRole('link', { name: shop.button, exact: true }).click()
    assert.equal(await visitor.getByLabel('Items').inputValue(), 'Tea')
    await visitor.getByLabel('Name', { exact: true }).fill('Ada')
    await post()
    await post()
    await visitor.getByText(shop.confirmation.receipt).waitFor()
    assert.equal((await fetch(edit.url)).status, 401)
    process.stdout.write(
      engine.name() +
        ' PASS mobile draft, rotation, approval, stale tab, live booking and generated shop with search and cart\n'
    )
  } finally {
    await browser.close()
    await edit.stop(true)
    await site.stop(true)
    service.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
