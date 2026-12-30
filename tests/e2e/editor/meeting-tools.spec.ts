import { expect, test, type Page } from '@playwright/test'

import { CanvasHelper } from '#tests/helpers/canvas'
import { cloudDiscoveryFixture } from '#tests/helpers/cloud/discovery'
import { pageModule } from '#tests/helpers/runner/browser/handle'

const origin = 'https://meetings.example.test'

async function meetingDocument(
  page: Page,
  kind: 'design' | 'board' | 'slides',
  supported?: boolean
) {
  const discovery = cloudDiscoveryFixture(origin)
  if (supported !== undefined) discovery.capabilities.meetingTools = supported
  const servers = await pageModule<typeof import('@/app/cloud/servers/store')>(
    page,
    '/src/app/cloud/servers/store.ts'
  )
  const connections = await pageModule<typeof import('@/app/cloud/sessions/connection')>(
    page,
    '/src/app/cloud/sessions/connection.ts'
  )
  const tabs = await pageModule<typeof import('@/app/tabs')>(page, '/src/app/tabs/index.ts')
  await page.evaluate(
    async ({ kind, discovery, origin, servers, connections, tabs }) => {
      const server = await servers.addCloudServer({ kind: 'self-hosted', url: origin })
      connections.cloudConnections.value = {
        [server.id]: { state: 'signed-in', discovery, account: null, failure: null, workspaces: [] }
      }
      const store = tabs.createDocumentTab(kind).store
      if (kind === 'design') {
        const frame = store.graph.createNode('FRAME', store.state.currentPageId, {
          name: 'Example',
          width: 320,
          height: 320,
          prototypeStart: 'Test flow'
        })
        store.select([frame.id])
      }
      if (kind === 'slides')
        store.graph.createNode('SLIDE', store.state.currentPageId, {
          name: 'Slide 1',
          width: 640,
          height: 360
        })
      store.setStorageDocumentSource(
        {
          providerId: 'openpencil-cloud',
          profileId: server.id,
          containerId: 'team',
          documentId: crypto.randomUUID()
        },
        kind
      )
    },
    { kind, discovery, origin, servers, connections, tabs }
  )
}

test.beforeEach(async ({ page }) => {
  await page.route(origin + '/**', (route) => route.fulfill({ status: 404 }))
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
})

test('a board requires advertised meeting tools and opens them only on demand', async ({
  page
}) => {
  const calls: string[] = []
  const answers = {
    poll: { manage: false, poll: null },
    timer: { manage: false, running: false, remaining: 0, revision: null },
    music: { manage: false, running: false, positionMs: 0, track: null, revision: null }
  }
  for (const [tool, json] of Object.entries(answers)) {
    await page.route(origin + '/**/' + tool, (route) => {
      calls.push(tool)
      return route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } })
    })
  }
  const trigger = page.getByTestId('session-poll')
  await meetingDocument(page, 'board')
  await expect(trigger).toHaveCount(0)
  await meetingDocument(page, 'board', false)
  await expect(trigger).toHaveCount(0)
  await meetingDocument(page, 'board', true)
  await expect(trigger).toHaveAccessibleName('Meeting tools')
  await expect(trigger).toHaveText('')
  await page.getByTestId('editor-show-ui').click()
  await expect(trigger).toHaveCount(1)
  await expect(trigger).toBeVisible()
  expect(calls).toEqual([])
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Meeting tools' })
  await expect(dialog.getByRole('timer')).toBeVisible()
  await expect(dialog.getByText('Waiting for a poll')).toBeVisible()
  await expect.poll(() => new Set(calls).size).toBe(3)
})

test('design hides the icon until Prototype is selected, including playback', async ({ page }) => {
  await meetingDocument(page, 'design', true)
  await expect(page.getByTestId('mode-design')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('session-poll')).toHaveCount(0)
  await page.getByTestId('mode-prototype').click()
  await expect(page.getByTestId('session-poll')).toBeVisible()
  await page.getByTestId('prototype-flow').filter({ hasText: 'Test flow' }).click()
  await page.getByTestId('prototype-play').click()
  const player = page.getByTestId('prototype-player')
  await player.getByTestId('session-poll').hover()
  await expect(player.getByRole('tooltip')).toHaveText('Meeting tools')
})

test('slide presentations keep the meeting tools icon', async ({ page }) => {
  await meetingDocument(page, 'slides', true)
  await page.getByTestId('deck').getByText('Present slides').click()
  await expect(page.getByTestId('audience').getByTestId('session-poll')).toHaveAccessibleName(
    'Meeting tools'
  )
})
