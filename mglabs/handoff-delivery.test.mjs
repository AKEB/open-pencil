import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { deliveryQueue } from './handoff-delivery.mjs'
test('a lost response and restart produce one task and no event for the other project', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'delivery-'))
  const file = join(folder, 'queue.db')
  const route = {
    connection: crypto.randomUUID(),
    receiver: 'https://a.invalid/tasks',
    documentId: crypto.randomUUID(),
    workspaceId: crypto.randomUUID()
  }
  const event = {
    id: crypto.randomUUID(),
    documentId: route.documentId,
    workspaceId: route.workspaceId,
    layerId: '1:1',
    type: 'baseline.set',
    revisionId: crypto.randomUUID()
  }
  const key = crypto.randomUUID()
  const tasks = new Set()
  const receiver = async (url, { headers }) => {
    expect(url).toBe(route.receiver)
    tasks.add(headers['idempotency-key'])
    return new Response(null, { status: 204 })
  }
  let queue = deliveryQueue(file, route)
  try {
    queue.enqueue(event)
    queue.enqueue(event)
    expect(() => queue.enqueue({ ...event, documentId: crypto.randomUUID() })).toThrow()
    expect(
      await queue.sendNext(
        key,
        async (...args) => {
          await receiver(...args)
          throw new Error('offline')
        },
        100
      )
    ).toBe('retry')
    queue.close()
    queue = deliveryQueue(file, {
      ...route,
      connection: crypto.randomUUID(),
      receiver: 'https://b.invalid/tasks'
    })
    expect(await queue.sendNext(key, receiver, 31000)).toBe('idle')
    queue.close()
    queue = deliveryQueue(file, route)
    expect(await queue.sendNext(key, receiver, 500)).toBe('idle')
    expect(await queue.sendNext(key, receiver, 31000)).toBe('sent')
    expect(await queue.sendNext(key, receiver, 50000)).toBe('idle')
    expect(tasks.size).toBe(1)
  } finally {
    queue.close()
    await rm(folder, { recursive: true, force: true })
  }
})

test('an operator disconnects a project during an outage and a stale worker cannot revive its messages', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'disabled-'))
  const file = join(folder, 'queue.db')
  const route = {
    connection: crypto.randomUUID(),
    receiver: 'https://a.invalid/tasks',
    workspaceId: crypto.randomUUID(),
    documentId: crypto.randomUUID()
  }
  const event = {
    id: crypto.randomUUID(),
    documentId: route.documentId,
    workspaceId: route.workspaceId,
    type: 'baseline.cleared',
    revisionId: null,
    layerId: 'private name'
  }
  const key = crypto.randomUUID()
  let calls = 0
  const send = () => {
    calls++
    return Promise.resolve(new Response(null, { status: 503 }))
  }
  const worker = deliveryQueue(file, route)
  const operator = deliveryQueue(file, route)
  try {
    worker.enqueue(event)
    expect(await worker.sendNext(key, send, 100)).toBe('retry')
    expect(operator.journal()).toEqual([{ id: event.id, attempts: 1, next: 30100, sent: null }])
    operator.disconnect()
    expect(worker.retry(event.id)).toBe(0)
    expect(() => worker.enqueue({ ...event, id: crypto.randomUUID() })).toThrow()
    expect(await worker.sendNext(key, send, 50000)).toBe('disabled')
    const independent = deliveryQueue(file, { ...route, connection: crypto.randomUUID() })
    try {
      expect(independent.journal()).toEqual([])
      independent.enqueue(event)
      expect(await independent.sendNext(key, send, 50000)).toBe('retry')
    } finally {
      independent.close()
    }
    const restarted = deliveryQueue(file, route)
    try {
      expect(await restarted.sendNext(key, send, 100000)).toBe('disabled')
    } finally {
      restarted.close()
    }
    expect(calls).toBe(2)
  } finally {
    worker.close()
    operator.close()
    await rm(folder, { recursive: true, force: true })
  }
})

test('an unavailable ticket cannot stall an unrelated layer, but a later event on the same layer stays ordered', async () => {
  const route = {
    connection: crypto.randomUUID(),
    receiver: 'https://tickets.invalid/inbox',
    documentId: crypto.randomUUID(),
    workspaceId: crypto.randomUUID()
  }
  const queue = deliveryQueue(':memory:', route)
  const key = crypto.randomUUID()
  const message = (layerId) => ({
    id: crypto.randomUUID(),
    documentId: route.documentId,
    workspaceId: route.workspaceId,
    layerId,
    type: 'baseline.set',
    revisionId: crypto.randomUUID()
  })
  const [first, second, other] = ['card', 'card', 'title'].map(message)
  const delivered = []
  const receive = async (url, init) => {
    delivered.push(JSON.parse(init.body).id)
    return new Response(null, { status: 204 })
  }
  try {
    for (const event of [first, second, other]) queue.enqueue(event)
    expect(await queue.sendNext(key, async () => new Response(null, { status: 503 }), 100)).toBe(
      'retry'
    )
    expect(await queue.sendNext(key, receive, 200)).toBe('sent')
    expect(delivered).toEqual([other.id])
    expect(await queue.sendNext(key, receive, 201)).toBe('idle')
    expect(await queue.sendNext(key, receive, 30100)).toBe('sent')
    expect(await queue.sendNext(key, receive, 30101)).toBe('sent')
    expect(delivered).toEqual([other.id, first.id, second.id])
  } finally {
    queue.close()
  }
})

test('only a complete Cloud page advances delivery, restart resumes and revocation prevents sending pending work', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'handoff-feed-'))
  const path = join(folder, 'delivery.db')
  const route = {
    connection: crypto.randomUUID(),
    receiver: 'https://tasks.invalid/events',
    workspaceId: crypto.randomUUID(),
    documentId: crypto.randomUUID()
  }
  const source = 'https://design.invalid'
  const cookie = 'session=test'
  const event = (sequence) => ({
    sequence,
    id: crypto.randomUUID(),
    layerId: 'layer',
    workspaceId: route.workspaceId,
    documentId: route.documentId,
    revisionId: null,
    type: 'baseline.cleared',
    actor: 'private'
  })
  const a = event(5),
    b = event(9)
  let q = deliveryQueue(path, route)
  try {
    const page =
      (after, items, next, more = false) =>
      async (url, options) => {
        expect(String(url)).toBe(
          source +
            '/api/v1/documents/' +
            route.documentId +
            '/handoff-events?after=' +
            after +
            '&limit=100'
        )
        expect(options.headers.cookie).toBe(cookie)
        expect(options.redirect).toBe('error')
        return Response.json({ version: 1, items, next, more })
      }
    await expect(
      q.pull(source, cookie, page(0, [a, { ...b, workspaceId: crypto.randomUUID() }], 9))
    ).rejects.toThrow()
    expect(q.journal()).toHaveLength(0)
    await q.pull(source, cookie, page(0, [a], 5, true))
    q.close()
    q = deliveryQueue(path, route)
    await q.pull(source, cookie, page(5, [b], 9))
    expect(q.journal()).toHaveLength(2)
    await expect(q.pull(source, cookie, page(9, [b], 9))).rejects.toThrow()
    await expect(
      q.pull(source, cookie, async () => new Response(null, { status: 404 }))
    ).rejects.toThrow()
    expect(
      await q.sendNext(crypto.randomUUID(), async () => {
        throw new Error('unexpected callback')
      })
    ).toBe('disabled')
  } finally {
    q.close()
    await rm(folder, { recursive: true, force: true })
  }
})
