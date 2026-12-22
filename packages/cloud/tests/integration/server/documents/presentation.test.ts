import { test, expect } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'
import * as v from 'valibot'

import { actor, testApp } from './publication-context'
test('presentation serves only raster screens to members and revokes the old link', async () => {
  const ctx = await testApp(actor, true)
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Private design' }
    })
    const path = '/api/presentations/manage/' + document.id
    const send = (data: unknown) =>
      ctx.app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })
    const frame = { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', links: [] }
    expect((await send([{ ...frame, comments: ['secret'] }])).status).toBe(400)
    for (const lifetime of [1, 4, 8, 24]) {
      const now = Date.now()
      const temporary = await send({ hours: lifetime, screens: [frame] })
      expect(temporary.status).toBe(200)
      const { token } = v.parse(v.object({ token: v.string() }), await temporary.json())
      const url = '/api/presentations/' + token + '/0'
      const entry = await ctx.runtime.database
        .selectFrom('documentPresentation')
        .select('expires')
        .where('token', '=', token)
        .executeTakeFirstOrThrow()
      expect(entry.expires.getTime()).toBeGreaterThanOrEqual(now + lifetime * 3600000)
      expect(entry.expires.getTime()).toBeLessThanOrEqual(Date.now() + lifetime * 3600000)
      for (const hours of [0, 25, 1.5, '1'])
        expect((await send({ hours, screens: [frame] })).status).toBe(400)
      expect((await ctx.app.request(url)).status).toBe(200)
      await ctx.runtime.database
        .updateTable('documentPresentation')
        .set({ expires: new Date(0) })
        .where('token', '=', token)
        .execute()
      expect((await ctx.app.request(url)).status).toBe(404)
    }
    const slide = (to: number) => ({ ...frame, links: [{ x: 0, y: 0, w: 10, h: 10, to }] })
    expect((await send(Array.from({ length: 100 }, () => slide(-1)))).status).toBe(200)
    expect((await send(Array.from({ length: 101 }, () => slide(-1)))).status).toBe(400)
    const field = { x: 2, y: 3, w: 30, h: 10 }
    expect(
      (await send([{ ...frame, fields: [{ ...field, value: 'private value' }] }])).status
    ).toBe(400)
    expect(
      (await send([{ ...frame, fields: Array.from({ length: 33 }, () => field) }])).status
    ).toBe(400)
    for (const slot of [0, -1, 32, 33, 1.5]) {
      const response = await send([
        {
          ...frame,
          fields: [
            {
              ...field,
              slot,
              rows: [
                ['Item', 'Price'],
                ['Orange', '200']
              ]
            }
          ]
        }
      ])
      expect(response.status).toBe(400)
    }
    const controls = await send([
      {
        ...frame,
        fields: [field],
        links: [
          { x: 0, y: 0, w: 0, h: 0, to: 1, key: 39 },
          { x: 0, y: 0, w: 10, h: 10, to: 1, key: 65 },
          { x: 0, y: 0, w: 10, h: 10, to: 1, drag: true }
        ]
      },
      { ...frame, links: [{ x: 0, y: 0, w: 10, h: 10, to: -1, timer: 800 }] }
    ])
    const published = v.parse(v.object({ token: v.string() }), await controls.json())
    const address = '/api/presentations/' + published.token + '/'
    const playable = await ctx.app.request(address + '0')
    const markup = await playable.text()
    expect(markup).toContain('autocomplete="off"')
    expect(markup).not.toContain('private value')
    expect(markup).toContain('data-scroll="39"')
    expect(markup).toContain('href="' + address + '1"')
    expect(markup).toContain('hidden data-key="65"')
    expect(markup).toContain('data-drag="1"')
    const nonce = markup.match(/<script nonce="([a-f0-9]+)"/)?.[1]
    expect(nonce).toBeTruthy()
    expect(playable.headers.get('content-security-policy')).toContain(
      "script-src 'nonce-" + nonce + "'"
    )
    expect(playable.headers.get('content-security-policy')).not.toContain('allow-same-origin')
    expect(await (await ctx.app.request(address + '1')).text()).toContain('hidden data-timer="800"')
    const response = await send([slide(1), slide(2), slide(-1)])
    expect(response.status).toBe(200)
    const token = v.parse(v.object({ token: v.string() }), await response.json()).token
    const url = '/api/presentations/' + token + '/0'
    const invite = (guestId: string | null) =>
      ctx.app.request(path + '/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, guestId })
      })
    expect((await invite('guest')).status).toBe(200)
    ctx.setActor({ userId: 'guest', email: 'guest@example.com', name: 'Guest' })
    expect((await ctx.app.request(url)).status).toBe(200)
    expect((await invite('second')).status).toBe(404)
    const params = { documentId: document.id }
    expect(await outcome(ctx.api.documents.download({ params }))).toMatchObject({ status: 404 })
    expect(await outcome(ctx.api.versions.list({ params, query: {} }))).toMatchObject({
      status: 404
    })
    expect(
      await ctx.runtime.database
        .selectFrom('documentGrant')
        .select('id')
        .where('userId', '=', 'guest')
        .execute()
    ).toHaveLength(0)
    ctx.setActor(actor)
    expect((await invite(null)).status).toBe(200)
    ctx.setActor({ userId: 'guest', email: 'guest@example.com', name: 'Guest' })
    expect((await ctx.app.request(url)).status).toBe(404)
    ctx.setActor(actor)
    const shown = await ctx.app.request(url)
    expect(shown.status).toBe(200)
    const html = await shown.text()
    expect(html).not.toContain('Private design')
    const base = '/api/presentations/' + token + '/'
    expect(html).toContain(base + '1?trail=0')
    const room = await ctx.app.request(base + '2?trail=0,1')
    expect(await room.text()).toContain(base + '1?trail=0')
    expect((await ctx.app.request(base + '2?trail=0,99')).status).toBe(404)
    expect(shown.headers.get('cache-control')).toContain('no-store')
    ctx.setActor(null)
    expect((await ctx.app.request(url)).status).toBe(401)
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values({ workspaceId: ctx.workspaceId, userId: 'bob', role: 'viewer' })
      .execute()
    ctx.setActor({ userId: 'bob', email: 'bob@example.com', name: 'Bob' })
    expect((await ctx.app.request(url)).status).toBe(200)
    expect((await send([frame])).status).toBe(404)
    await ctx.runtime.database
      .deleteFrom('workspaceMember')
      .where('userId', '=', 'bob')
      .where('workspaceId', '=', ctx.workspaceId)
      .execute()
    expect((await ctx.app.request(url)).status).toBe(404)
    expect((await ctx.app.request(base + '2?trail=0,1')).status).toBe(404)
    ctx.setActor({ userId: 'stranger', name: 'B', email: 'b@example.com' })
    expect((await ctx.app.request(url)).status).toBe(404)
    expect((await send(null)).status).toBe(404)
    ctx.setActor(actor)
    // A rejected publication must leave the working presentation available.
    expect((await send([slide(2)])).status).toBe(400)
    expect((await ctx.app.request(url)).status).toBe(200)
    await ctx.runtime.database
      .updateTable('documentPresentation')
      .set({ expires: new Date(0) })
      .where('token', '=', token)
      .execute()
    expect((await ctx.app.request(url)).status).toBe(404)
    expect((await ctx.app.request(base + '2?trail=0,1')).status).toBe(404)
    const existing = await send([frame])
    const previousToken = v.parse(v.object({ token: v.string() }), await existing.json()).token
    const previousURL = '/api/presentations/' + previousToken + '/0'
    const screens = Array.from({ length: 45 }, (_, i) => slide(i === 44 ? -1 : i + 1))
    if (!screens[1]) throw new Error('No second screen')
    screens[1].image = 'data:image/png;base64,iVBORw0KGgo' + 'A'.repeat(1200000)
    const payload = JSON.stringify(screens)
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
    const checksum = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join(
      ''
    )
    const uploadId = crypto.randomUUID()
    const chunk = (part: number) => ({
      uploadId,
      checksum,
      chunk: payload.slice(450000 * part, 450000 * (part + 1)),
      part,
      final: part === 2
    })
    expect((await send(chunk(0))).status).toBe(200)
    expect((await send(chunk(2))).status).toBe(409)
    ctx.setActor({ userId: 'stranger', name: 'B', email: 'b@example.com' })
    expect((await send(chunk(1))).status).toBe(404)
    ctx.setActor(actor)
    expect((await send(chunk(1))).status).toBe(200)
    expect(await (await send(chunk(1))).json()).toEqual({ next: 2 })
    expect((await send({ ...chunk(1), chunk: 'incorrect' })).status).toBe(409)
    expect((await send({ ...chunk(2), chunk: 'corrupt' })).status).toBe(400)
    expect((await ctx.app.request(url)).status).toBe(404)
    expect((await ctx.app.request(previousURL)).status).toBe(200)
    const replacement = await send(chunk(2))
    expect((await ctx.app.request(previousURL)).status).toBe(404)
    expect((await send(chunk(2))).status).toBe(409)
    expect(replacement.status).toBe(200)
    const fresh = v.parse(v.object({ token: v.string() }), await replacement.json()).token
    expect((await ctx.app.request(url)).status).toBe(404)
    const nextURL = '/api/presentations/' + fresh + '/0'
    expect((await ctx.app.request(nextURL)).status).toBe(200)
    const finalURL =
      '/api/presentations/' +
      fresh +
      '/44?trail=' +
      Array.from({ length: 44 }, (_, i) => i).join(',')
    expect((await ctx.app.request(finalURL)).status).toBe(200)
    ctx.setActor({ userId: 'stranger', name: 'B', email: 'b@example.com' })
    expect((await ctx.app.request(finalURL)).status).toBe(404)
    ctx.setActor(actor)
    expect((await send(null)).status).toBe(200)
    expect((await ctx.app.request(finalURL)).status).toBe(404)
    expect((await ctx.app.request(nextURL)).status).toBe(404)
  } finally {
    await ctx.runtime.close()
  }
})

test('a retrospective keeps the remaining votes on rejoin, rejects double spending and freezes the result', async () => {
  const ctx = await testApp()
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Retro' }
    })
    const path = '/api/v1/documents/' + document.id + '/poll'
    const send = (data: unknown) =>
      ctx.app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })
    const start = {
      action: 'start',
      previous: null,
      question: 'Priority?',
      choices: ['Docs', 'Bugs'],
      quota: 1,
      seconds: 60
    }
    const { poll } = await (await send(start)).json()
    const id = poll.id
    expect(poll.remaining).toBe(60)
    expect(poll.totals).toEqual([])
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values({ workspaceId: ctx.workspaceId, userId: 'bob', role: 'viewer' })
      .execute()
    ctx.setActor({ userId: 'bob', name: 'Bob', email: 'b@example.org' })
    const vote = (choice: number) => send({ action: 'vote', id, choice })
    expect((await send(start)).status).toBe(404)
    expect((await Promise.all([vote(0), vote(1)])).map((r) => r.status).sort()).toEqual([200, 409])
    const fresh = await (await ctx.app.request(path)).json()
    expect(fresh.poll.remaining).toBeLessThanOrEqual(60)
    expect(fresh.poll.mine).toHaveLength(1)
    expect(fresh.poll.totals).toEqual([])
    const expected = fresh.poll.mine[0] === 0 ? [1, 0] : [0, 1]
    const retry = await (await vote(fresh.poll.mine[0])).json()
    expect(retry.poll.totals).toEqual(fresh.poll.totals)
    ctx.setActor(actor)
    const final = await (await send({ action: 'stop', id })).json()
    expect(final.poll.remaining).toBe(0)
    expect(final.poll.mine).toEqual([])
    expect(final.poll.totals).toEqual(expected)
    ctx.setActor({ userId: 'bob', name: 'Bob', email: 'b@example.org' })
    const resumed = await (await ctx.app.request(path)).json()
    expect(resumed.poll.totals).toEqual(expected)
    expect(resumed.poll.mine).toEqual(fresh.poll.mine)
    ctx.setActor(actor)
    expect((await vote(0)).status).toBe(409)
    expect((await send({ ...start, previous: id })).status).toBe(200)
    expect((await vote(0)).status).toBe(409)
    const reopened = await (await ctx.app.request(path)).json()
    expect(reopened.history).toEqual([
      {
        id,
        question: start.question,
        choices: start.choices,
        totals: expected,
        endedAt: expect.any(String)
      }
    ])
    expect(JSON.stringify(reopened.history)).not.toContain('bob')
    ctx.setActor({ userId: 'bob', name: 'Bob', email: 'b@example.org' })
    expect(await (await ctx.app.request(path)).json()).not.toHaveProperty('history')
    ctx.setActor({ userId: 'stranger', name: 'Visitor', email: 'stranger@example.org' })
    expect((await ctx.app.request(path)).status).toBe(404)
  } finally {
    await ctx.runtime.close()
  }
})

const memoryProxy = process.env.MGLABS_APACHE_DRILL === 'memory'
test.skipIf(!memoryProxy && process.env.MGLABS_APACHE_DRILL !== '1')(
  `a publisher crosses a 1 MiB ${memoryProxy ? 'emulated proxy' : 'Apache'} request limit, survives lost acknowledgement and revokes a 45-screen link`,
  async () => {
    const { proxyThroughApache, proxyWithLimit } =
      await import('@open-pencil/test-support/reverse-proxy')
    const ctx = await testApp(actor, true)
    try {
      const { document } = await ctx.api.documents.create({
        params: { workspaceId: ctx.workspaceId },
        body: { name: 'Test only' }
      })
      const start = memoryProxy ? proxyWithLimit : proxyThroughApache
      const proxy = await start((req) => ctx.app.fetch(req))
      try {
        const path = proxy.url + '/api/presentations/manage/' + document.id
        const post = (data: unknown) =>
          fetch(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
          })
        const small = { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', links: [] }
        const data = Array.from({ length: 45 }, (_, i) => ({
          ...small,
          image: small.image.replace('AAAANSUhEUg==', 'A'.repeat(33001)),
          links: [{ x: 0, y: 0, w: 40, h: 40, to: i < 44 ? i + 1 : -1 }]
        }))
        const initial = await post([small])
        expect(initial.status).toBe(200)
        const link = (token: string) => proxy.url + '/api/presentations/' + token + '/'
        const old = link(v.parse(v.object({ token: v.string() }), await initial.json()).token)
        const oversized = await post(data)
        expect(oversized.status).toBe(413)
        await oversized.body?.cancel()
        const payload = JSON.stringify(data)
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
        const checksum = Array.from(new Uint8Array(hash), (b) =>
          b.toString(16).padStart(2, '0')
        ).join('')
        const uploadId = crypto.randomUUID()
        const chunk = (part: number) => ({
          part,
          uploadId,
          checksum,
          chunk: payload.slice(500000 * part, 500000 * (part + 1)),
          final: (part + 1) * 500000 >= payload.length
        })
        expect((await post(chunk(0))).status).toBe(200)
        expect((await post(chunk(1))).status).toBe(200)
        expect(await (await post(chunk(1))).json()).toEqual({ next: 2 })
        expect((await fetch(old + '0')).status).toBe(200)
        const damaged = { ...chunk(2), chunk: chunk(2).chunk + 'X' }
        expect((await post(damaged)).status).toBe(400)
        expect((await fetch(old + '0')).status).toBe(200)
        const final = await post(chunk(2))
        expect(final.status).toBe(200)
        const current = link(v.parse(v.object({ token: v.string() }), await final.json()).token)
        expect((await fetch(old + '0')).status).toBe(404)
        for (let i = 0; i < 45; i++) {
          const page = await fetch(current + i)
          expect(page.status).toBe(200)
          const html = await page.text()
          if (i < 44) expect(html).toContain('/' + (i + 1) + '?trail=' + i)
        }
        expect((await post(null)).status).toBe(200)
        expect((await fetch(current + '44')).status).toBe(404)
      } finally {
        await proxy.close()
      }
    } finally {
      await ctx.runtime.close()
    }
  },
  60000
)

test('a guest approval cannot follow a replacement published by the previous server during rollback', async () => {
  const ctx = await testApp(actor, true)
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Release rehearsal' }
    })
    const path = '/api/presentations/manage/' + document.id
    const post = (url: string, body: unknown) =>
      ctx.app.request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    const frame = { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', links: [] }
    const { token } = v.parse(
      v.object({ token: v.string() }),
      await (await post(path, [frame])).json()
    )
    expect((await post(path + '/guest', { token, guestId: 'guest' })).status).toBe(200)
    ctx.setActor({ userId: 'guest', email: 'guest@example.com', name: 'Guest' })
    const view = (id: string) => ctx.app.request('/api/presentations/' + id + '/0')
    expect((await view(token)).status).toBe(200)
    // On document conflict v0.18.2 writes only these four columns. It knows nothing about guests.
    const next = crypto.randomUUID()
    await ctx.runtime.database
      .updateTable('documentPresentation')
      .set({
        token: next,
        payload: JSON.stringify([frame, frame]),
        author: actor.userId,
        expires: new Date(Date.now() + 60000)
      })
      .where('documentId', '=', document.id)
      .execute()
    expect((await view(token)).status).toBe(404)
    expect((await view(next)).status).toBe(404)
    ctx.setActor(actor)
    expect((await view(next)).status).toBe(200)
    expect((await post(path + '/guest', { token: next, guestId: 'guest' })).status).toBe(200)
    ctx.setActor({ userId: 'guest', email: 'guest@example.com', name: 'Guest' })
    expect((await view(next)).status).toBe(200)
  } finally {
    await ctx.runtime.close()
  }
})

test('a shopper opens details, swaps a nested dialog and returns to the original product without leaving the approved show', async () => {
  const ctx = await testApp(actor, true)
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Catalog' }
    })
    const publish = (screens: unknown[]) =>
      ctx.app.request('/api/presentations/manage/' + document.id, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(screens)
      })
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='
    const link = { x: 0, y: 0, w: 30, h: 20 }
    const screens = [
      { image, links: [{ ...link, to: 1, overlay: true }] },
      { image, dim: 0.2, outside: true, links: [{ ...link, to: 2, overlay: true }] },
      { image, links: [{ ...link, to: 3, overlay: true, swap: true }] },
      {
        image,
        links: [
          { ...link, to: -1 },
          { ...link, to: 4 }
        ]
      },
      { image, links: [{ ...link, to: -1 }] }
    ]
    const response = await publish(screens)
    expect(response.status).toBe(200)
    const { token } = v.parse(v.object({ token: v.string() }), await response.json())
    const base = '/api/presentations/' + token + '/'
    const view = async (s: string) => (await ctx.app.request(base + s)).text()
    expect(await view('0')).toContain(base + '1?layers=0')
    const details = await view('1?layers=0')
    expect(details).toContain(base + '2?layers=0,1')
    expect(details).toContain('data-dismiss')
    expect(details).toContain('opacity:0.2')
    expect(await view('2?layers=0,1')).toContain(base + '3?layers=0,1')
    const confirm = await view('3?layers=0,1')
    expect(confirm.match(/<img /g)).toHaveLength(3)
    expect(confirm).toContain(base + '1?layers=0')
    expect(confirm).toContain(base + '4?trail=0')
    expect(confirm).not.toContain('data-dismiss=')
    expect(await view('4?trail=0')).toContain('href="' + base + '0"')
    for (const invalid of ['0,0', '2', '0,10', '-1', '1,', '3,2'])
      expect((await ctx.app.request(base + '2?layers=' + invalid)).status).toBe(404)
    expect((await publish([{ image, links: [{ ...link, to: 0, swap: true }] }])).status).toBe(400)
    expect((await publish([{ image, dim: 1.1, links: [] }])).status).toBe(400)
  } finally {
    await ctx.runtime.close()
  }
})

test('after reopening the file a publisher sees the current invitation, and a stale tab cannot revoke a replacement', async () => {
  const ctx = await testApp(actor, true)
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Invitations' }
    })
    const path = '/api/presentations/manage/' + document.id
    const post = (suffix: string, body: unknown) =>
      ctx.app.request(path + suffix, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    const show = async () =>
      v.parse(
        v.object({ token: v.string() }),
        await (
          await post('', [{ image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==', links: [] }])
        ).json()
      ).token
    const current = () => ctx.app.request(path + '/current')
    const first = await show()
    expect((await post('/guest', { token: first, guestId: 'guest' })).status).toBe(200)
    const info = await current()
    expect(info.status).toBe(200)
    expect(info.headers.get('cache-control')).toContain('no-store')
    expect(await info.json()).toEqual({
      token: first,
      expires: expect.any(String),
      guestId: 'guest'
    })
    ctx.setActor({ userId: 'guest', email: 'guest@example.com', name: 'Guest' })
    expect((await current()).status).toBe(404)
    expect((await post('/revoke', { token: first })).status).toBe(404)
    ctx.setActor(actor)
    const second = await show()
    expect((await post('/revoke', { token: first })).status).toBe(409)
    expect(await (await current()).json()).toMatchObject({ token: second, guestId: null })
    expect((await post('/revoke', { token: second })).status).toBe(200)
    expect(await (await current()).json()).toBeNull()
    expect((await ctx.app.request('/api/presentations/' + second + '/0')).status).toBe(404)
  } finally {
    await ctx.runtime.close()
  }
})
