import { expect, test } from 'bun:test'

import { actor, testApp } from './publication-context'

test('a facilitator can pause a workshop while viewers rejoin, without a stale window restarting it', async () => {
  const ctx = await testApp()
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Team' }
    })
    const path = '/api/v1/documents/' + document.id + '/timer'
    const send = (action: string, revision: string | null, seconds?: number) =>
      ctx.app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, revision, seconds })
      })
    const start = await send('start', null, 180)
    expect(start.status).toBe(200)
    const { revision } = await start.json()
    expect((await send('start', null, 180)).status).toBe(409)
    const paused = await (await send('pause', revision)).json()
    expect(paused.running).toBe(false)
    expect(paused.remaining).toBeGreaterThan(175)
    expect((await send('stop', revision)).status).toBe(409)
    ctx.setActor({ userId: 'bob', name: 'Bob', email: 'b@example.org' })
    expect((await ctx.app.request(path)).status).toBe(404)
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values({ workspaceId: ctx.workspaceId, userId: 'bob', role: 'viewer' })
      .execute()
    const joined = await (await ctx.app.request(path)).json()
    expect(joined.remaining).toBe(paused.remaining)
    expect(joined.manage).toBe(false)
    expect((await send('resume', paused.revision)).status).toBe(404)
    ctx.setActor(actor)
    const resumed = await (await send('resume', paused.revision)).json()
    expect(resumed.running).toBe(true)
    const extended = await (await send('extend', resumed.revision)).json()
    expect(extended.remaining).toBeGreaterThan(230)
    expect((await (await send('stop', extended.revision)).json()).remaining).toBe(0)
  } finally {
    await ctx.runtime.close()
  }
})
