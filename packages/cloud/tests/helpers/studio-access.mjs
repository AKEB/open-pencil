import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { testApp } from '#cloud-tests/integration/server/documents/publication-context'
import { selectors, chromium, webkit, expect } from '@playwright/test'

import { repoPath } from '@open-pencil/test-support/paths'

selectors.setTestIdAttribute('data-test-id')
const origin = 'http://localhost:27973'
const director = { userId: crypto.randomUUID(), email: 'owner@example.org', name: 'Director' }
const employee = { userId: crypto.randomUUID(), email: 'viewer@example.org', name: 'Staff' }
const ctx = await testApp(director, true, false, true)
const { workspaceId } = ctx
const { document: doc } = await ctx.api.documents.create({
  params: { workspaceId },
  body: { name: 'Orders' }
})
await ctx.runtime.database
  .insertInto('workspaceMember')
  .values({ workspaceId, userId: employee.userId, role: 'viewer' })
  .execute()

const approved = await ctx.app.request(
  '/api/v1/documents/' + doc.id + '/templates/campaignLayout',
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Store',
      revision: null,
      content: JSON.stringify({
        version: 1,
        brand: 'Orders',
        title: 'Today',
        action: 'Join',
        style: 'night'
      })
    })
  }
)
assert.equal(approved.status, 200)
const browsers = []
const preferences = JSON.stringify({ version: 1, onboarding: { aiSetup: 'done' } })
let pending = Promise.resolve()
const waitForRoleMs = 18000
async function open(engine, actor) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  browsers.push(browser)
  const page = await browser.newPage({
    storageState: {
      cookies: [],
      origins: [
        { origin, localStorage: [{ name: 'open-pencil:preferences:v1', value: preferences }] }
      ]
    }
  })
  page.setDefaultTimeout(waitForRoleMs)
  await page.route(origin + '/api/**', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    pending = pending.then(async () => {
      ctx.setActor(actor)
      const response = await ctx.app.request(url.pathname + url.search, {
        method: req.method(),
        body: req.postData() ?? undefined,
        headers: { 'Content-Type': 'application/json' }
      })
      process.stdout.write(
        actor.name +
          ' ' +
          req.method() +
          ' ' +
          url.pathname.split('/').at(-1) +
          ' ' +
          response.status +
          '\n'
      )
      const body = await response.text()
      return route.fulfill({
        status: response.status,
        body,
        contentType: response.headers.get('content-type') ?? undefined
      })
    })
    return pending
  })
  await page.goto(origin + '/?test')
  await page
    .getByTestId('canvas-element')
    .and(page.locator('[data-ready="1"]'))
    .waitFor({ timeout: 60000 })
  await page.locator('#loader').waitFor({ state: 'detached' })
  const id = await page.evaluate(
    async ({ actor, workspaceId, documentId }) => {
      const serverPath = '/src/app/cloud/servers/store.ts'
      const sessionPath = '/src/app/cloud/sessions/connection.ts'
      const { addCloudServer } = await import(serverPath)
      const { cloudConnections } = await import(sessionPath)
      const server = await addCloudServer({ kind: 'self-hosted', url: location.origin })
      cloudConnections.value = {
        [server.id]: {
          state: 'signed-in',
          discovery: {
            apiURL: location.origin + '/api',
            serverURL: location.origin,
            capabilities: {}
          },
          account: { id: actor.userId, name: actor.name, email: actor.email },
          workspaces: [],
          failure: null
        }
      }
      const s = window.openPencil.getStore()
      const layer = s.graph.createNode('RECTANGLE', s.state.currentPageId, {
        name: 'Payment',
        width: 160,
        height: 48,
        fills: [
          { type: 'SOLID', visible: true, opacity: 1, color: { r: 0.2, g: 0.4, b: 0.7, a: 1 } }
        ]
      })
      s.select([layer.id])
      s.setStorageDocumentSource(
        {
          providerId: 'openpencil-cloud',
          profileId: server.id,
          containerId: workspaceId,
          documentId
        },
        'Orders'
      )
      if (actor.name === 'Staff') s.setReadOnly(true)
      return layer.id
    },
    { actor, workspaceId, documentId: doc.id }
  )
  const inspect = page.getByTestId('mode-inspect')
  await expect(inspect).toBeVisible({ timeout: waitForRoleMs })
  await inspect.click()
  await expect(page.getByTestId('dev-inspect')).toBeVisible({ timeout: waitForRoleMs })
  return { page, inspect, id }
}
try {
  const admin = await open(chromium, director)
  if (!process.env.ONLY_LINKS) {
    const viewer = await open(webkit, employee)
    const panel = admin.page.getByTestId('inspect-widget')
    await panel.locator('summary').first().click()
    const policy = panel.locator('select').first()
    await policy.selectOption('editors')
    await expect(viewer.inspect).toHaveCount(0, { timeout: waitForRoleMs })
    await expect(viewer.page.getByTestId('properties-tab-code')).toHaveCount(0)
    await viewer.page.keyboard.press('Shift+d')
    const state = await viewer.page.evaluate(() => {
      const store = window.openPencil.getStore()
      store.startInspect()
      return [store.state.canvasView.id, ...store.state.selectedIds]
    })
    assert.deepEqual(state, ['edit', viewer.id])
    await expect(admin.inspect).toBeVisible()
    await policy.selectOption('all')
    await expect(viewer.inspect).toBeVisible({ timeout: waitForRoleMs })
    await viewer.inspect.click()
    await expect(viewer.page.getByTestId('dev-inspect')).toBeVisible()
    const inspector = viewer.page.getByTestId('inspect-widget')
    await inspector.locator('summary').first().click()
    await expect(inspector.getByTestId('custom-inspector')).toHaveCount(0)
    await expect(inspector.getByLabel('JSON', { exact: true })).toHaveAttribute('readonly', '')
    await expect(inspector.getByLabel(/Extension catalog|Каталог расширений/)).toHaveCount(0)
    await inspector.locator('summary').first().click()
    await connectorScenario(admin.page, viewer.page)
    await proofScenario(viewer.page)
    await expect(viewer.page.getByTestId('handoff-png')).toBeVisible()
    await expect(viewer.page.getByTestId('handoff-png')).toBeEnabled()
    const [file, receipt] = await Promise.all([
      viewer.page.waitForEvent('download'),
      viewer.page.waitForResponse((r) => r.url().endsWith('/receipt')),
      viewer.page.getByTestId('handoff-png').click()
    ])
    assert.equal(receipt.status(), 204)
    const downloaded = await readFile(await file.path())
    assert.equal(downloaded.subarray(1, 4).toString(), 'PNG')
    const events = await ctx.runtime.database
      .selectFrom('adminAuditEvent')
      .select(['actorUserId', 'metadata'])
      .where('subjectId', '=', doc.id)
      .where('action', '=', 'document.export-reported')
      .execute()
    assert.deepEqual(events, [{ actorUserId: employee.userId, metadata: {} }])
    process.stdout.write('PASS exported PNG belongs to viewer in audit, no path or file name\n')
    process.stdout.write('PASS Inspect revoked and restored in another browser, same selection\n')
  }
  await admin.page.evaluate(async () => {
    const dialog = '/src/app/cloud/sharing/dialog.ts'
    const { cloudShareOpen } = await import(dialog)
    cloudShareOpen.value = true
  })
  const studio = admin.page.getByTestId('studio-teams')
  await studio.locator('summary').click()
  const rules = studio.getByLabel(/Links for this workspace|Ссылки команды/)
  const access = admin.page
    .locator('[aria-labelledby="share-link-heading"] [role="combobox"]')
    .filter({ hasNot: admin.page.locator('option') })
  await expect(access.first()).toBeVisible()
  await studio.locator('fieldset,[role=alert]').first().waitFor()
  await rules.selectOption('disabled')
  await studio.getByText(/Save policy|Сохранить правило/).click()
  await expect(access).toHaveCount(0)
  await rules.selectOption('inherit')
  await studio.getByText(/Save policy|Сохранить правило/).click()
  await expect(access.first()).toBeVisible()
  await studio.getByPlaceholder(/Folder name|Название папки/).fill('QA')
  await studio.getByText(/Create inside|Создать внутри/).click()
  const folder = studio.locator('select').last()
  await expect(folder.locator('option')).toHaveCount(2)
  await folder.selectOption({ label: 'QA' })
  await studio.getByText(/Move current file|Переместить текущий файл/).click()
  await expect(studio.getByRole('button', { name: 'Orders' })).toBeDisabled()
  process.stdout.write('PASS UI link policy and moving file into folder\n')
} finally {
  for (const browser of browsers) await browser.close()
  await ctx.runtime.close()
}

async function connectorScenario(admin, viewer) {
  const a = admin.getByTestId('workspace-connector'),
    b = viewer.getByTestId('workspace-connector')
  for (const panel of [a, b]) await panel.locator('summary').first().click()
  await a.getByPlaceholder('Orders').fill('Orders')
  await a.locator('textarea').fill('Order history')
  await a.locator('details > summary').last().click()
  await a.getByLabel(/Имя для команды|Team template name/).fill('Orders API')
  admin.once('dialog', (d) => d.accept())
  await a.getByText(/Опубликовать для команды|Publish to team/).click()
  await expect(a.locator('strong')).toHaveText('Orders API')
  await b.locator('details > summary').last().click()
  const connect = b.getByRole('button', { name: /^(Connect|Подключить)$/ })
  const disconnect = b.getByRole('button', { name: /Revoke access|Отозвать доступ/ })
  const personal = await viewer.evaluate(async () => {
    const modulePath = '/src/app/integrations/mcp/store.ts'
    const {
      createMCPConnectionDraft,
      saveMCPConnectionDraft,
      mcpConnectionSettings,
      enabledMCPConnections
    } = await import(modulePath)
    const link = {
      ...createMCPConnectionDraft(),
      name: 'Personal',
      url: 'https://jobs.example.org/mcp',
      enabled: true
    }
    try {
      saveMCPConnectionDraft(link)
      return 'unrestricted'
    } catch {
      const old = saveMCPConnectionDraft({ ...link, enabled: false })
      mcpConnectionSettings.value.connections.find((c) => c.id === old.id).enabled = true
      return enabledMCPConnections.value.length
    }
  })
  assert.equal(personal, 0)
  process.stdout.write(
    'PASS restored personal MCP settings and direct activation cannot override team approval\n'
  )
  const rejected = viewer.waitForEvent('dialog')
  const clickTask = connect.click()
  const deny = await rejected
  await deny.dismiss()
  await clickTask
  await expect(disconnect).toHaveCount(0)
  const approved = viewer.waitForEvent('dialog')
  const confirmTask = connect.click()
  const grant = await approved
  assert.match(grant.message(), /Order history/)
  await grant.accept()
  await confirmTask
  await expect(disconnect).toBeVisible()
  const tools = () =>
    viewer.evaluate(async () => {
      const modulePath = '/src/app/integrations/mcp/index.ts'
      const { buildACPMCPServers, buildPiMCPServers } = await import(modulePath)
      const acp = await buildACPMCPServers({ authorizationToken: null }),
        pi = await buildPiMCPServers({ authorizationToken: null })
      return [acp.find((s) => s.name === 'Orders')?.url, pi.Orders?.url]
    })
  assert.deepEqual(await tools(), ['https://jobs.example.org/mcp', 'https://jobs.example.org/mcp'])
  admin.once('dialog', (d) => d.accept())
  await a.getByText(/Снять с публикации|Withdraw/).click()
  await expect(disconnect).toHaveCount(0, { timeout: waitForRoleMs })
  assert.deepEqual(await tools(), [undefined, undefined])
  process.stdout.write(
    'PASS connector publication, denial, consent, ACP and Pi discovery and revocation\n'
  )
}

async function proofScenario(page) {
  const panel = page.getByTestId('campaign-proof')
  await panel.locator('summary').first().click()
  await panel.locator('summary').nth(1).click()
  await panel.getByText(/Load copy|Загрузить копию/).click()
  await panel.getByPlaceholder(/Заголовок|Headline/).fill('Early booking')
  await panel
    .locator('input[type=file]')
    .setInputFiles(repoPath('tests/fixtures/vectorize/pilot_avatar.png'))
  const result = page.waitForEvent('download')
  await panel.getByText(/Generate PNG in Cloud|Создать PNG через Cloud/).click()
  const png = await readFile(await (await result).path())
  assert.equal(png.readUInt32BE(16), 768)
  assert.equal(png.readUInt32BE(20), 432)
  assert.ok(png.length > 5000)
  process.stdout.write('PASS team viewer downloads a protected PNG with photo and title\n')
}
