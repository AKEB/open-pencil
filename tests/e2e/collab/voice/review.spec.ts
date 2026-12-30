import { chromium, expect, test } from '@playwright/test'

import { createPeer, roomLinkPath, share, startRelay, type Peer } from '#tests/helpers/collab/room'
import { FAKE_MICROPHONE_ARGS, muteButton, voicePopover } from '#tests/helpers/collab/voice'

test.use({ launchOptions: { args: FAKE_MICROPHONE_ARGS } })

test('a design review lets one viewer stop following and another refuse audio without interrupting the host', async ({
  browser
}) => {
  test.setTimeout(120000)
  const relay = await startRelay()
  // Chromium's fake permission prompt applies to the entire browser. Keep it
  // on the host only so the other browser can deny the viewer's microphone.
  const hostBrowser = await chromium.launch({
    args: [...FAKE_MICROPHONE_ARGS, '--use-fake-ui-for-media-stream']
  })
  const peers: Peer[] = []
  try {
    const host = await createPeer(hostBrowser, 'Host', relay.url)
    peers.push(host)
    await share(host)
    const join = async (name: string) => {
      const peer = await createPeer(browser, name, relay.url, { path: roomLinkPath() })
      peers.push(peer)
      await expect(peer.page.getByTestId('room-screen')).toHaveCount(0, { timeout: 15000 })
      return peer
    }
    const viewer = await join('Viewer')
    const silent = await join('Silent')
    await expect(host.page.getByTestId('collab-peer-avatar')).toHaveCount(2)
    const cdp = await silent.context.newCDPSession(silent.page)
    const { targetInfo } = await cdp.send('Target.getTargetInfo')
    if (!targetInfo.browserContextId) throw new Error('Missing viewer browser context')
    await cdp.send('Browser.setPermission', {
      browserContextId: targetInfo.browserContextId,
      permission: { name: 'microphone' },
      setting: 'denied',
      origin: new URL(silent.page.url()).origin
    })
    await host.page.bringToFront()
    await host.page.getByRole('button', { name: 'Start voice call', exact: true }).click()
    await voicePopover(host.page)
      .getByRole('button', { name: 'Start voice call', exact: true })
      .click()
    await expect(muteButton(host.page)).toBeVisible()
    await host.page.keyboard.press('Escape')
    const rect = await host.canvas.canvas.boundingBox()
    if (!rect) throw new Error('Missing canvas')
    await host.page.mouse.move(rect.x + 125, rect.y + 90)
    await host.page.mouse.move(rect.x + 165, rect.y + 120, { steps: 5 })
    const note = viewer.page.getByTestId('cursor-note')
    const sendNote = async (text: string) => {
      await host.page.getByTestId('cursor-compose').click()
      const input = host.page.getByTestId('cursor-input')
      await input.fill(text)
      await expect(note).toHaveCount(0)
      await input.press('Enter')
      await expect(note).toContainText(text)
    }
    await host.page.getByTestId('cursor-compose').click()
    await host.page.getByTestId('invite-follow').click()
    await expect(viewer.page.getByTestId('review-invitation')).toContainText('Host')
    await expect(viewer.page.getByTestId('follow-frame')).toHaveCount(0)
    await silent.page.getByTestId('invite-dismiss').click()
    await expect(silent.page.getByTestId('review-invitation')).toHaveCount(0)
    await viewer.page.getByTestId('invite-accept').click()
    await expect(viewer.page.getByTestId('follow-frame')).toBeVisible()
    await expect(silent.page.getByTestId('follow-frame')).toHaveCount(0)
    await viewer.page.keyboard.press('Escape')
    await expect(viewer.page.getByTestId('follow-frame')).toHaveCount(0)
    await expect(viewer.page.getByTestId('review-invitation')).toHaveCount(0)
    await sendNote('Цена < 400 ₽')
    await expect(silent.page.getByTestId('cursor-note')).toContainText('Цена < 400 ₽')
    await expect(note).toHaveCount(0, { timeout: 12000 })
    for (const [peer, mark] of [
      [host, '🎉'],
      [viewer, '👍']
    ] as const) {
      const area = await peer.canvas.canvas.boundingBox()
      if (!area) throw new Error('Missing canvas')
      await peer.page.mouse.move(area.x + 220, area.y + 160, { steps: 6 })
      await peer.page.getByTestId('cursor-compose').click()
      await peer.page
        .getByRole('group', { name: 'Reactions for 8 seconds' })
        .getByRole('button', { name: mark })
        .click()
    }
    const reactions = silent.page.getByTestId('cursor-note')
    await expect(reactions).toHaveCount(2)
    for (const mark of ['🎉', '👍'])
      await expect(reactions.filter({ hasText: mark })).toHaveCount(1)
    await expect(reactions).toHaveCount(0, { timeout: 12000 })
    await viewer.page.getByTestId('pages-item').hover()
    await viewer.page
      .getByTestId('page-presence-card')
      .getByRole('button', { name: 'Follow Host' })
      .click()
    const frame = viewer.page.getByTestId('follow-frame')
    await expect(frame).toBeVisible()
    await viewer.page.keyboard.press('Escape')
    await expect(frame).toHaveCount(0)
    await silent.page.getByRole('button', { name: 'Join voice call', exact: true }).click()
    await voicePopover(silent.page)
      .getByRole('button', { name: 'Join voice call', exact: true })
      .click()
    await expect(voicePopover(silent.page).getByRole('alert')).toBeVisible()
    await expect(muteButton(silent.page)).toHaveCount(0)
    await expect(muteButton(host.page)).toBeVisible()
    await host.context.setOffline(true)
    try {
      await expect(muteButton(host.page)).toHaveCount(0)
    } finally {
      await host.context.setOffline(false)
    }
    await expect(
      host.page.getByRole('button', { name: 'Start voice call', exact: true })
    ).toBeVisible()
    await expect(muteButton(host.page)).toHaveCount(0)
    await host.page.bringToFront()
    await host.page.getByRole('button', { name: 'Start voice call', exact: true }).click()
    await voicePopover(host.page)
      .getByRole('button', { name: 'Start voice call', exact: true })
      .click()

    await expect(muteButton(host.page)).toBeVisible()
    await sendNote('Макет принят')
    await host.page.reload()
    await expect(note).toHaveCount(0, { timeout: 5000 })
    await expect(
      host.page.getByRole('button', { name: 'Start voice call', exact: true })
    ).toBeVisible({ timeout: 15000 })
    await expect(muteButton(host.page)).toHaveCount(0)
  } finally {
    await Promise.all(peers.map((peer) => peer.context.close()))
    await hostBrowser.close()
    await relay.close()
  }
})
