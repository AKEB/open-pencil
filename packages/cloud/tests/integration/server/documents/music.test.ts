import { test, expect } from 'bun:test'

import { actor, testApp } from './publication-context'

test('a late attendee joins at the current position, cannot pause for others and observes the same pause when rejoining', async () => {
  const ctx = await testApp()
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Workshop' }
    })
    const path = '/api/v1/documents/' + document.id + '/music'
    const send = (command: unknown) =>
      ctx.app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(command)
      })
    const state = async () => (await ctx.app.request(path)).json()
    expect((await state()).track).toBeNull()
    const start = { action: 'start', revision: null, track: 'grove' }
    expect((await send({ ...start, track: 'https://untrusted.invalid/audio' })).status).toBe(400)
    const first = await (await send(start)).json()
    expect(first.running).toBe(true)
    const guest = { userId: 'guest', email: 'g@example.org', name: 'Guest' }
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values({ workspaceId: ctx.workspaceId, userId: guest.userId, role: 'viewer' })
      .execute()
    await Bun.sleep(100)
    ctx.setActor(guest)
    const late = await state()
    expect(late.positionMs).toBeGreaterThanOrEqual(90)
    expect(late.track).toBe('grove')
    expect(late.manage).toBe(false)
    const pause = { action: 'pause', revision: first.revision }
    expect((await send(pause)).status).toBe(404)
    ctx.setActor(actor)
    const paused = await (await send(pause)).json()
    expect(paused.running).toBe(false)
    await Bun.sleep(80)
    ctx.setActor(guest)
    expect((await state()).positionMs).toBe(paused.positionMs)
    ctx.setActor(actor)
    const resume = { action: 'resume', revision: paused.revision }
    const replies = await Promise.all([send(resume), send(resume)])
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409])
    const resumed = await state()
    expect(resumed.positionMs).toBeGreaterThanOrEqual(paused.positionMs)
    expect(resumed.running).toBe(true)
    expect((await send({ action: 'stop', revision: resumed.revision })).status).toBe(200)
    expect((await state()).track).toBeNull()
    ctx.setActor({ ...guest, userId: 'outside' })
    expect((await ctx.app.request(path)).status).toBe(404)
  } finally {
    await ctx.runtime.close()
  }
}, 30000)
