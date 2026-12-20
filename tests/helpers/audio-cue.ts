import { expect, type Page } from '@playwright/test'

export async function checkCue(page: Page, bytes: Uint8Array, withAudio: boolean) {
  const levels = await page.evaluate(async (data) => {
    const context = new OfflineAudioContext(1, 48000, 48000)
    const track = await context.decodeAudioData(new Uint8Array(data).buffer).catch(() => null)
    if (!track) return null
    const channel = track.getChannelData(0)
    const active = []
    for (let i = 0; i < channel.length; i++) if (Math.abs(channel[i]) > 0.05) active.push(i)
    return active.length
      ? { first: active[0] / 48, span: (active[active.length - 1] - active[0]) / 48 }
      : null
  }, Array.from(bytes))
  if (!withAudio) {
    expect(levels).toBeNull()
    return
  }
  expect(levels).not.toBeNull()
  expect(levels?.first).toBeGreaterThan(5)
  expect(levels?.first).toBeLessThan(200)
  expect(levels?.span).toBeGreaterThan(95)
  expect(levels?.span).toBeLessThan(265)
}
