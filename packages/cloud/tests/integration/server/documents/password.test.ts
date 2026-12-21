import { expect, test } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'
import * as v from 'valibot'

import { actor, testApp } from './publication-context'

test('a password is mandatory for a guest prototype, including direct slide URLs and tabs open across a password change', async () => {
  const ctx = await testApp(actor, true, true)
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Product release' }
    })
    const path = '/api/presentations/manage/' + document.id
    const post = (url: string, data: unknown) =>
      ctx.app.request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data)
      })
    const frame = { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', links: [] }
    const { token } = v.parse(
      v.object({ token: v.string() }),
      await (await post(path, [frame])).json()
    )
    const base = '/api/presentations/' + token + '/'
    const invite = (password?: string) =>
      post(path + '/guest', { token, guestId: 'guest', password })
    const guest = { userId: 'guest', email: 'guest@example.com', name: 'Guest' }
    const pass = 'Draft products 555'
    expect((await invite()).ok).toBe(false)
    expect((await invite(pass)).status).toBe(200)
    ctx.setActor(guest)
    const read = (screen: string, cookie = '') =>
      ctx.app.request(base + screen, { headers: { cookie } })
    expect((await read('0')).status).toBe(403)
    expect(await (await read('play')).text()).toContain('type="password"')
    expect((await post(base + 'unlock', { password: 'bad' })).status).toBe(403)
    const response = await post('http://internal.example.org' + base + 'unlock', { password: pass })
    expect(response.headers.get('set-cookie')).toContain('Secure')
    const cookie = response.headers.get('set-cookie') ?? ''
    expect(cookie).toContain('HttpOnly')
    expect(cookie).not.toContain(pass)
    const grant = cookie.split(';')[0]
    expect((await read('0', grant)).status).toBe(200)
    expect((await read('play?check=1', grant)).status).toBe(204)
    ctx.setActor(actor)
    expect((await invite('New release 746')).ok).toBe(true)
    ctx.setActor(guest)
    expect((await read('play?check=1', grant)).status).toBe(403)
    expect((await read('0', grant)).status).toBe(403)
    expect((await post(base + 'unlock', { password: pass })).status).toBe(403)
  } finally {
    await ctx.runtime.close()
  }
}, 30000)

test('removing one reviewer blocks their active pass and direct URL without interrupting another reviewer', async () => {
  const ctx = await testApp(actor, true, true)
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Two approvals' }
    })
    const path = '/api/presentations/manage/' + document.id
    const post = (url: string, data: unknown) =>
      ctx.app.request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data)
      })
    const { token } = v.parse(
      v.object({ token: v.string() }),
      await (
        await post(path, [{ image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', links: [] }])
      ).json()
    )
    const guests = ['design', 'dev']
    const invite = (guestId: string[], previousGuestIds: string[], password?: string) =>
      post(path + '/guest', { guestId, previousGuestIds, password, token })
    const base = '/api/presentations/' + token + '/'
    const pass = 'Two reviewers 206'
    expect((await invite(guests, [])).status).toBe(403)
    expect((await invite(['dev', 'dev'], [], pass)).status).toBe(400)
    expect((await invite(['dev,design'], [], pass)).status).toBe(400)
    expect((await invite(guests, [], pass)).status).toBe(200)
    const login = (userId: string) =>
      ctx.setActor({ userId, email: userId + '@example.com', name: userId })
    const grants = new Map<string, string>()
    for (const id of guests) {
      login(id)
      const unlock = await post(base + 'unlock', { password: pass })
      expect(unlock.status).toBe(204)
      const cookie = (unlock.headers.get('set-cookie') ?? '').split(';')[0]
      if (!cookie) throw new Error('Missing pass for invited guest')
      grants.set(id, cookie)
    }
    ctx.setActor(actor)
    expect((await invite(['dev'], guests)).status).toBe(200)
    expect((await invite(['design'], guests)).status).toBe(404)
    expect((await invite(guests, ['dev'])).status).toBe(403)
    for (const id of [...guests, 'de']) {
      login(id)
      const request = (suffix: string) =>
        ctx.app.request(base + suffix, { headers: { cookie: grants.get(id) ?? '' } })
      expect((await request('play?check=1')).status).toBe(id === 'dev' ? 204 : 404)
      expect((await request('0')).status).toBe(id === 'dev' ? 200 : 404)
      if (id !== 'dev') expect((await post(base + 'unlock', { password: pass })).status).toBe(404)
      expect(
        await outcome(ctx.api.documents.download({ params: { documentId: document.id } }))
      ).toMatchObject({ status: 404 })
    }
  } finally {
    await ctx.runtime.close()
  }
}, 30000)

test('the public Cloud contract requires a password before metadata, image links and room tickets, including older clients', async () => {
  const ctx = await testApp(actor, true, true)
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Launch assets' }
    })
    const create = (password?: string) =>
      ctx.api.sharing.createShare({
        params: { documentId: document.id },
        body: { permission: 'view', password }
      })
    const denied = { status: 403, code: 'forbidden' }
    expect(await outcome(create())).toEqual(denied)
    const password = 'Unreleased work 321'
    const { share, secret, path } = await create(password)
    expect(share.protected).toBe(true)
    expect(path).not.toContain(password)
    const params = { shareId: share.id }
    const see = ctx.api.publicSharing
    const read = (value: string, credential?: string) =>
      see.resolveShare({ params, body: { secret: value, password: credential } })
    ctx.setActor(null)
    expect(await outcome(read(secret))).toEqual(denied)
    expect(await outcome(see.document({ params, body: { secret } }))).toEqual(denied)
    expect(
      await outcome(
        see.imageLinks({
          params,
          body: { secret, checksums: ['AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='] }
        })
      )
    ).toEqual(denied)
    expect(await outcome(see.collaborationTicket({ params, body: { secret } }))).toEqual(denied)
    const grant = (await read(secret, password)).resolution.accessSecret
    if (!grant) throw new Error('No temporary access')
    expect((await read(grant)).resolution.documentId).toBe(document.id)
    ctx.setActor(actor)
    await ctx.api.sharing.updateShare({
      params: { documentId: document.id, ...params },
      body: { password: 'New protection 535' }
    })
    ctx.setActor(null)
    expect(await outcome(read(grant))).toEqual({ status: 404, code: 'not_found' })
  } finally {
    await ctx.runtime.close()
  }
}, 30000)

test('recovering a deleted design keeps both passwords but never brings back passes issued before deletion', async () => {
  const ctx = await testApp(actor, true, true)
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Campaign' }
    })
    const params = { documentId: document.id }
    const password = 'Design review 6830'
    const { share, secret } = await ctx.api.sharing.createShare({
      params,
      body: { permission: 'view', password }
    })
    const path = '/api/presentations/manage/' + document.id
    const post = (url: string, body: unknown) =>
      ctx.app.request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
    const { token } = v.parse(
      v.object({ token: v.string() }),
      await (
        await post(path, [{ image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', links: [] }])
      ).json()
    )
    const base = '/api/presentations/' + token + '/'
    const visitor = { userId: 'guest', email: 'guest@example.org', name: 'Guest' }
    const invite = await post(path + '/guest', { token, guestId: visitor.userId, password })
    expect(invite.status).toBe(200)
    const resolve = (value: string, key?: string) =>
      ctx.api.publicSharing.resolveShare({
        params: { shareId: share.id },
        body: { secret: value, password: key }
      })
    const frame = (cookie: string) => ctx.app.request(base + '0', { headers: { cookie } })
    const ticket = async () =>
      (await post(base + 'unlock', { password })).headers.get('set-cookie')?.split(';')[0] ?? ''
    ctx.setActor(visitor)
    const before = await ticket()
    expect((await frame(before)).status).toBe(200)
    const code = (await resolve(secret, password)).resolution.accessSecret
    if (!code) throw new Error('Missing grant')
    ctx.setActor(actor)
    await ctx.api.documents.remove({ params })
    ctx.setActor(visitor)
    expect((await frame(before)).status).toBe(404)
    ctx.setActor(actor)
    await ctx.api.documents.restore({ params })
    ctx.setActor(visitor)
    expect((await frame(before)).status).toBe(403)
    expect(await outcome(resolve(code))).toMatchObject({ status: 404 })
    expect(await outcome(resolve(secret))).toMatchObject({ status: 403 })
    expect((await resolve(secret, password)).resolution.documentId).toBe(document.id)
    expect((await frame(await ticket())).status).toBe(200)
  } finally {
    await ctx.runtime.close()
  }
}, 30000)
