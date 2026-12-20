import { readFile } from 'node:fs/promises'

import { fromUint8Array } from 'js-base64'

import { repoPath } from '@open-pencil/test-support/paths'

import { expect } from '#tests/e2e/fixtures'
import type { setupHandoff } from '#tests/helpers/handoff'
import { demoDeck } from '#tests/helpers/slide-demo'

export async function showExternalVideo({
  editor,
  id,
  drop
}: Pick<ReturnType<typeof setupHandoff>, 'editor' | 'id' | 'drop'>) {
  const { page } = editor
  const seen: string[] = []
  const media = await readFile(repoPath('packages/demos/videos/toolbar.webm'))
  const live = process.env.MGLABS_LIVE_PLAYER === '1'
  const example = live ? 'M7lc1UVf-VE' : 'AbC_dE-f123'
  const target = 'https://www.youtube-nocookie.com/embed/' + example
  const pattern = 'https://www.youtube-nocookie.com/**'
  const player =
    '<video muted playsinline controls loop src="data:video/webm;base64,' +
    fromUint8Array(media) +
    '"></video>'
  await page.route(pattern, async (route) => {
    if (live) {
      if (route.request().isNavigationRequest()) seen.push(route.request().url())
      return route.continue()
    }
    seen.push(route.request().url())
    await route.fulfill({ contentType: 'text/html', body: player })
  })
  try {
    await drop(await demoDeck(), 'Seminar.fig')
    const deck = id('deck')
    await deck.getByText('Speaker notes', { exact: true }).click()
    const input = deck.getByLabel('YouTube URL')
    await input.fill('https://youtu.be.example.com/AbC_dE-f123')
    await expect(deck.getByText('Attach video')).toBeDisabled()
    await input.fill('https://youtu.be/' + example + '?si=private')
    await deck.getByText('Attach video').click()
    await expect(input).toHaveValue(target)
    await deck.getByText('Present slides').click()
    const audience = id('audience')
    const load = audience.getByText('Load video from YouTube')
    await expect(load).toBeVisible()
    expect(seen).toEqual([])
    await load.click()
    const frame = audience.frameLocator('iframe[aria-label="YouTube"]')
    const video = frame.locator('video').first()
    if (live) {
      await video.evaluate((v) => {
        if (v instanceof HTMLVideoElement) v.muted = true
      })
      await frame
        .getByRole('button', { name: /^(Play|Воспроизвести)( .*|$)/i })
        .first()
        .click({ timeout: 12000 })
    } else await video.evaluate((v) => (v as HTMLVideoElement).play())
    await expect
      .poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime))
      .toBeGreaterThan(0)
    await video.evaluate((v) => (v as HTMLVideoElement).pause())
    await expect(video).toHaveJSProperty('paused', true)
    await audience.getByText('Next').click()
    await expect(audience.locator('iframe')).toHaveCount(0)
    await audience.getByText('Previous').click()
    await expect(load).toBeVisible()
    await page.context().setOffline(true)
    await expect(audience.getByText('Video unavailable offline')).toBeVisible()
    await expect(audience.locator('iframe')).toHaveCount(0)
    expect(seen).toEqual([target])
  } finally {
    await page.context().setOffline(false)
    await page.unroute(pattern)
  }
}
