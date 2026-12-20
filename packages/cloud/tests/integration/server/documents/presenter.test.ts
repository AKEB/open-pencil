import { test, expect } from 'bun:test'

import { actor, testApp } from './publication-context'

test('a presenter can close only the delegated poll. A manager can recover control. Delegation neither discloses votes nor transfers edit rights', async () => {
  const ctx = await testApp()
  try {
    const { workspaceId } = ctx,
      db = ctx.runtime.database
    const { document } = await ctx.api.documents.create({
      params: { workspaceId },
      body: { name: 'Quarterly slides' }
    })
    const bob = { userId: crypto.randomUUID(), email: 'speaker@example.org', name: 'Bob' }
    await db
      .insertInto('user')
      .values({
        id: bob.userId,
        name: bob.name,
        email: bob.email,
        emailVerified: true,
        image: null,
        banExpires: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })
      .execute()
    await db
      .insertInto('workspaceMember')
      .values({ workspaceId, userId: bob.userId, role: 'viewer' })
      .execute()
    const path = '/api/v1/documents/' + document.id + '/poll'
    const post = (input: unknown) =>
      ctx.app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input)
      })
    const read = async () => (await ctx.app.request(path)).json()
    const start = {
      action: 'start',
      question: 'Ship?',
      choices: ['Yes', 'No'],
      seconds: 300,
      quota: 1,
      previous: null
    }
    const { poll, control } = await (await post(start)).json()
    const id = poll.id
    const offer = { action: 'delegate', id, control, email: bob.email }
    const stop = { action: 'stop', id }
    ctx.setActor(bob)
    expect((await post(offer)).status).toBe(404)
    expect((await post(stop)).status).toBe(404)
    expect((await post({ action: 'vote', id, choice: 1 })).status).toBe(200)
    ctx.setActor(actor)
    expect((await post({ ...offer, email: 'outside@example.org' })).status).toBe(404)
    expect((await post(offer)).status).toBe(200)
    expect((await post(offer)).status).toBe(409)
    expect((await post(stop)).status).toBe(404)
    const manager = await read()
    expect(manager.mayStop).toBe(false)
    expect((await post({ ...offer, email: null, control: manager.control })).status).toBe(200)
    ctx.setActor(bob)
    expect((await post(stop)).status).toBe(404)
    ctx.setActor(actor)
    expect((await post({ ...offer, control: (await read()).control })).status).toBe(200)
    ctx.setActor(bob)
    const delegated = await read()
    expect(delegated.mayStop).toBe(true)
    expect(delegated.manage).toBe(false)
    expect(delegated.poll.totals).toEqual([])
    expect(delegated.history).toBeUndefined()
    expect((await post({ action: 'vote', id, choice: 0 })).status).toBe(409)
    expect((await (await post(stop)).json()).poll.totals).toEqual([0, 1])
    expect((await post({ ...start, previous: id })).status).toBe(404)
    ctx.setActor(actor)
    const next = await (await post({ ...start, previous: id })).json()
    ctx.setActor(bob)
    expect((await post({ ...stop, id: next.poll.id })).status).toBe(404)
  } finally {
    await ctx.runtime.close()
  }
})
