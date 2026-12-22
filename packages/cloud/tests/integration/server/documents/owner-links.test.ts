import { test, expect } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'

import { actor, testApp } from './publication-context'

test('one owner disables existing and new links across two workspaces. A second owner remains independent. Reopening under a password rule cannot restore anonymous access', async () => {
  const ctx = await testApp(actor, true)
  try {
    const { api, workspaceId } = ctx
    const add = async (slug: string) =>
      (await api.workspaces.create({ body: { name: slug, slug } })).workspace.id
    const make = async (ws: string) =>
      (await api.documents.create({ params: { workspaceId: ws }, body: { name: 'Brief' } }))
        .document.id
    const a = await make(workspaceId),
      b = await make(await add('designers'))
    const link = (documentId: string, password?: string) =>
      api.sharing.createShare({ params: { documentId }, body: { permission: 'view', password } })
    const original = await link(a),
      second = await link(b)
    const read = ({ share, secret }: typeof original) =>
      api.publicSharing.resolveShare({ params: { shareId: share.id }, body: { secret } })
    const route = '/api/v1/documents/' + a + '/owner-links'
    const policy = (mode: string, revision: string | null = null) =>
      ctx.app.request(route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, revision })
      })
    const other = { userId: 'bob', email: 'bob@example.org', name: 'Bob' }
    ctx.setActor(other)
    const outside = await make(await add('partners'))
    const unrelated = await link(outside)
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values({ workspaceId, userId: 'bob', role: 'admin' })
      .execute()
    expect((await policy('disabled')).status).toBe(404)
    ctx.setActor(actor)
    const blocked = await policy('disabled')
    expect(blocked.status).toBe(200)
    const state = await blocked.json()
    expect(state.mode).toBe('disabled')
    expect((await policy('inherit')).status).toBe(409)
    for (const id of [a, b]) expect(await outcome(link(id))).toMatchObject({ status: 403 })
    ctx.setActor(null)
    for (const old of [original, second])
      expect(await outcome(read(old))).toMatchObject({ status: 404 })
    expect((await read(unrelated)).resolution.documentId).toBe(outside)
    ctx.setActor(actor)
    expect((await policy('password', state.revision)).status).toBe(200)
    expect(await outcome(link(b))).toMatchObject({ status: 403 })
    const secured = await link(b, 'Launch draft 456')
    expect(secured.share.protected).toBe(true)
    ctx.setActor(null)
    expect(await outcome(read(original))).toMatchObject({ status: 404 })
    expect(await outcome(read(secured))).toMatchObject({ status: 403 })
  } finally {
    await ctx.runtime.close()
  }
})

test('F186 | one guest loses personal links to two workspaces and a pending invitation, while the other guest and another owner stay connected', async () => {
  const ctx = await testApp(actor, true)
  try {
    const { api, workspaceId } = ctx
    const db = ctx.runtime.database
    const guest = { userId: crypto.randomUUID(), email: 'review@example.com', name: 'Reviewer' }
    const other = { userId: crypto.randomUUID(), email: 'other@example.com', name: 'Second' }
    const add = async (slug: string) =>
      (await api.workspaces.create({ body: { slug, name: slug } })).workspace.id
    const make = async (id: string) =>
      (await api.documents.create({ params: { workspaceId: id }, body: { name: 'Order' } }))
        .document.id
    const a = await make(workspaceId),
      b = await make(await add('east'))
    const now = new Date()
    await db
      .insertInto('user')
      .values(
        [guest, other].map((u) => ({
          id: u.userId,
          name: u.name,
          email: u.email,
          emailVerified: true,
          image: null,
          banExpires: null,
          createdAt: now,
          updatedAt: now
        }))
      )
      .execute()
    ctx.setActor(other)
    const outside = await make(await add('west'))
    for (const documentId of [a, b, outside]) {
      await db
        .insertInto('documentGrant')
        .values({
          id: crypto.randomUUID(),
          documentId,
          userId: guest.userId,
          permission: 'view',
          createdBy: actor.userId
        })
        .execute()
    }
    await db
      .insertInto('documentGrant')
      .values({
        id: crypto.randomUUID(),
        documentId: a,
        userId: other.userId,
        permission: 'view',
        createdBy: actor.userId
      })
      .execute()
    await db
      .insertInto('documentInvitation')
      .values({
        id: crypto.randomUUID(),
        documentId: b,
        emailNormalized: guest.email,
        permission: 'view',
        tokenHash: 'test',
        invitedBy: actor.userId,
        invitedAt: now,
        expiresAt: new Date(now.getTime() + 3600000),
        acceptedAt: null,
        revokedAt: null
      })
      .execute()
    const revoke = () =>
      ctx.app.request('/api/v1/documents/' + a + '/owner-links/revoke-guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: guest.email.toUpperCase() })
      })
    expect((await revoke()).status).toBe(404)
    const read = (documentId: string) => api.documents.access({ params: { documentId } })
    ctx.setActor(guest)
    await read(a)
    await read(b)
    ctx.setActor(actor)
    expect(await (await revoke()).json()).toEqual({ grants: 2, invitations: 1 })
    expect(await (await revoke()).json()).toEqual({ grants: 0, invitations: 0 })
    ctx.setActor(guest)
    for (const id of [a, b]) expect(await outcome(read(id))).toMatchObject({ status: 404 })
    await read(outside)
    ctx.setActor(other)
    await read(a)
  } finally {
    await ctx.runtime.close()
  }
})
