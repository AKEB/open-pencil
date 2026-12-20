import assert from 'node:assert/strict'

import { actor, testApp } from '#cloud-tests/integration/server/documents/publication-context'
import { chromium, webkit } from '@playwright/test'

import { repoPath } from '@open-pencil/test-support/paths'

const bundle = await Bun.build({
  entrypoints: [repoPath('src/app/collab/workshop-music.ts')],
  target: 'browser'
})
assert.ok(bundle.success)
const code = await bundle.outputs[0].text()
for (const engine of [chromium, webkit]) {
  const ctx = await testApp()
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    const { document: doc } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Design review' }
    })
    const path = '/api/v1/documents/' + doc.id + '/music'
    const guest = { userId: 'late', email: 'late@example.org', name: 'Late attendee' }
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values({ workspaceId: ctx.workspaceId, userId: guest.userId, role: 'viewer' })
      .execute()
    const send = async (data) => {
      ctx.setActor(actor)
      const response = await ctx.app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data)
      })
      assert.equal(response.status, 200)
      return response.json()
    }
    async function join(person) {
      const page = await browser.newPage()
      await page.setContent('<button>Listen</button>')
      await page.addScriptTag({ type: 'module', content: code + '\nwindow.Player=WorkshopPlayer' })
      await page.waitForFunction(() => !!window.Player)
      await page.evaluate(() => {
        document.querySelector('button').onclick = async () => {
          const context = new AudioContext()
          const analyzer = context.createAnalyser()
          const quiet = context.createGain()
          quiet.gain.value = 0
          analyzer.connect(quiet).connect(context.destination)
          await context.resume()
          window.player = new window.Player(context, analyzer)
          window.level = () => {
            const samples = new Float32Array(analyzer.fftSize)
            analyzer.getFloatTimeDomainData(samples)
            return samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
          }
        }
      })
      await page.getByText('Listen').click()
      await page.waitForFunction(() => !!window.player, null, { timeout: 5000 })
      return {
        async update() {
          ctx.setActor(person)
          const state = await (await ctx.app.request(path)).json()
          const offset = await page.evaluate((data) => {
            window.player.update(data)
            return window.player.positionMs
          }, state)
          if (state.running) assert.ok(Math.abs(state.positionMs - offset) < 100)
          return state
        },
        mute: () => page.evaluate(() => window.player.stop()),
        async audible(on) {
          await page.waitForTimeout(240)
          await page.waitForFunction(
            (expected) => (expected ? window.level() > 0.002 : window.level() === 0),
            on,
            { timeout: 3000 }
          )
        }
      }
    }
    const host = await join(actor)
    const first = await send({ action: 'start', track: 'rain', revision: null })
    await host.update()
    await host.audible(true)
    await Bun.sleep(900)
    const late = await join(guest)
    const entry = await late.update()
    assert.ok(entry.positionMs > 1000 && !entry.manage)
    await late.audible(true)
    await late.mute()
    await late.audible(false)
    await host.audible(true)
    await late.update()
    await late.audible(true)
    const paused = await send({ action: 'pause', revision: first.revision })
    for (const device of [host, late]) {
      assert.equal((await device.update()).positionMs, paused.positionMs)
      await device.audible(false)
    }
    await send({ action: 'resume', revision: paused.revision })
    for (const device of [host, late]) {
      await device.update()
      await device.audible(true)
    }
    process.stdout.write(
      engine.name() + ' joined ' + entry.positionMs + ' ms, mute, pause, resume passed\n'
    )
  } finally {
    await browser.close()
    await ctx.runtime.close()
  }
}
