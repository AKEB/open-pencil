import assert from 'node:assert/strict'

import { seed } from '#cloud-tests/helpers/capacity'
import {
  encodeRelayClientFrame,
  decodeRelayServerFrame,
  createRelayServerAssembler
} from '#cloud/contract'
import { accountSeats } from '#cloud/server/billing'
import { chromium } from '@playwright/test'
import * as Y from 'yjs'

import { COLLAB_ACTIONS, RELAY_SERVER_PEER, decodeRoomUpdate } from '@open-pencil/collab'

const { runtime, documentId, workspaceId, tickets, relay } = await seed()
const editors = process.argv.includes('--mixed') ? 20 : 0
const limit = 250 + editors
const times = []
let hub = relay(undefined, limit)
const peers = new Set()
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request, server) {
    if (
      request.headers.get('origin') === server.url.origin &&
      server.upgrade(request, { data: {} })
    )
      return
    return new Response('<title>Seats</title>', { headers: { 'Content-Type': 'text/html' } })
  },
  websocket: {
    open(ws) {
      const assembler = createRelayServerAssembler(() => 1048576)
      ws.data.connection = hub.connect({
        send(data) {
          const message = assembler.push(data)
          if (message.type === 'frame') {
            const frame = decodeRelayServerFrame(message.data)
            if (frame.type === 'welcome') peers.add(frame.peerId)
          }
          ws.sendBinary(data)
        },
        close(code, reason) {
          ws.close(code, reason)
        }
      })
    },
    message(ws, data) {
      ws.data.connection.receive(new Uint8Array(data))
    },
    close(ws) {
      ws.data.connection.closed()
    }
  }
})
let browser
try {
  const seats = () => accountSeats(runtime.database, 'owner')
  assert.equal(await seats(), 1)
  const users = Array.from({ length: limit + 1 }, (_, i) => ({
    userId: 'review-' + i,
    name: 'Guest ' + i,
    email: 'guest' + i + '@example.org'
  }))
  await runtime.database
    .insertInto('workspaceMember')
    .values(
      users.map(({ userId }, i) => ({
        userId,
        workspaceId,
        role: i >= 250 && i < limit ? 'editor' : 'viewer'
      }))
    )
    .execute()
  browser = await chromium.launch({ channel: 'chrome' })
  const pages = await Promise.all(
    Array.from({ length: 5 }, async () => {
      const page = await browser.newPage()
      await page.goto(server.url.href)
      return page
    })
  )
  async function join(page, people) {
    const messages = await Promise.all(
      people.map(async (user) => {
        const ticket = await tickets.issueUserTicket(user, documentId)
        assert.equal(
          ticket.permission,
          users.indexOf(user) >= 250 && users.indexOf(user) < limit ? 'edit' : 'view'
        )
        return [...encodeRelayClientFrame({ type: 'auth', token: ticket.token })]
      })
    )
    return page.evaluate((batch) => {
      window.clients ??= []
      return Promise.all(
        batch.map(
          (bytes) =>
            new Promise((resolve, reject) => {
              const socket = new WebSocket('ws://' + location.host + '/api/collaboration/relay')
              socket.binaryType = 'arraybuffer'
              window.clients.push(socket)
              const timer = setTimeout(() => reject(new Error('Admission timeout')), 15000)
              socket.onopen = () => socket.send(Uint8Array.from(bytes))
              socket.onmessage = (event) => {
                if (socket.capture) socket.capture.push([...new Uint8Array(event.data)])
                clearTimeout(timer)
                resolve('admitted')
              }
              socket.onclose = (e) => {
                clearTimeout(timer)
                resolve(e.reason)
              }
            })
        )
      )
    }, messages)
  }
  const opened = async () =>
    (
      await Promise.all(
        pages.map((page) =>
          page.evaluate(() => window.clients.filter((s) => s.readyState === WebSocket.OPEN).length)
        )
      )
    ).reduce((a, b) => a + b, 0)
  const start = performance.now()
  for (let i = 0; i < limit; i += 10) {
    const t = performance.now()
    const result = await join(pages[(i / 10) % pages.length], users.slice(i, i + 10))
    times.push(performance.now() - t)
    assert.ok(
      result.every((r) => r === 'admitted'),
      JSON.stringify(result)
    )
  }
  assert.equal(peers.size, limit)
  assert.equal(await opened(), limit)
  process.stdout.write(
    '250 viewers and ' +
      editors +
      ' editors connected in ' +
      Math.round(performance.now() - start) +
      ' ms\n'
  )
  assert.equal(await seats(), 1 + editors)
  console.log({
    p95BatchOfTenMs: times.toSorted((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1],
    serverRSS: process.memoryUsage().rss
  })
  const order = editors ? await exerciseOrders(pages) : null
  const extra = users.slice(limit)
  const [reason] = await join(pages[0], extra)
  assert.match(reason, /full/)
  await pages[0].evaluate(
    () =>
      new Promise((resolve) => {
        const first = window.clients[0]
        first.addEventListener('close', () => resolve(), { once: true })
        first.close()
      })
  )
  assert.deepEqual(await join(pages[1], extra), ['admitted'])
  await hub.recheckAccess()
  assert.equal(await opened(), limit)
  await runtime.database
    .deleteFrom('workspaceMember')
    .where('workspaceId', '=', workspaceId)
    .where('userId', '=', extra[0].userId)
    .execute()
  await hub.recheckAccess()
  await pages[1].waitForFunction(
    () => window.clients.at(-1).readyState === WebSocket.CLOSED,
    null,
    { timeout: 5000 }
  )
  assert.equal(await opened(), limit - 1)
  assert.equal(await seats(), 1 + editors)
  await runtime.database
    .updateTable('workspaceMember')
    .set({ role: 'editor' })
    .where('workspaceId', '=', workspaceId)
    .where('userId', '=', users[2].userId)
    .execute()
  assert.equal(await seats(), 2 + editors)
  console.log(
    'Viewer promotion counted once. Replacement joined and was revoked.',
    limit - 1,
    'remain'
  )
  if (order) {
    await hub.close()
    hub = relay(undefined, limit)
    const page = pages[0]
    assert.deepEqual(await join(page, [users[0]]), ['admitted'])
    const sync = encodeRelayClientFrame({
      type: 'message',
      namespace: COLLAB_ACTIONS.syncStep1,
      target: RELAY_SERVER_PEER,
      payload: Y.encodeStateVector(new Y.Doc())
    })
    await page.evaluate(
      (data) => {
        const client = window.clients.at(-1)
        client.capture = []
        client.send(Uint8Array.from(data))
      },
      [...sync]
    )
    await page.waitForFunction(() => window.clients.at(-1).capture.length > 0, null, {
      timeout: 10000
    })
    const frames = await page.evaluate(() => window.clients.at(-1).capture)
    const restored = received(frames, true)
    assert.deepEqual(restored, order)
    process.stdout.write('All order lines and the same price survived relay restart\n')
  }
} finally {
  await browser?.close()
  server.stop(true)
  await hub.close()
  await runtime.close()
}

function received(frames, reply = false) {
  const assembler = createRelayServerAssembler(() => 1048576)
  const order = new Y.Doc()
  try {
    for (const bytes of frames) {
      const message = assembler.push(Uint8Array.from(bytes))
      if (message.type !== 'frame') continue
      const frame = decodeRelayServerFrame(message.data)
      if (
        frame.type !== 'message' ||
        frame.namespace !== (reply ? COLLAB_ACTIONS.syncReply : COLLAB_ACTIONS.yjsUpdate)
      )
        continue
      const update = decodeRoomUpdate(frame.payload, { limit: 1048576, compressed: reply })
      assert.ok(update)
      Y.applyUpdateV2(order, update)
    }
    return order.getMap('order').toJSON()
  } finally {
    order.destroy()
  }
}

async function exerciseOrders(pages) {
  const expected = new Y.Doc()
  const writes = Array.from({ length: editors }, (_, i) => {
    const writer = new Y.Doc()
    const order = writer.getMap('order')
    order.set('item-' + i, i + 1)
    order.set('price', 100 + i)
    const payload = Y.encodeStateAsUpdateV2(writer)
    Y.applyUpdateV2(expected, payload)
    writer.destroy()
    return [
      ...encodeRelayClientFrame({
        type: 'message',
        namespace: COLLAB_ACTIONS.yjsUpdate,
        target: null,
        payload
      })
    ]
  })
  const result = expected.getMap('order').toJSON()
  expected.destroy()
  assert.equal(Object.keys(result).length, editors + 1)
  // Five tabs each hold 50 readers, then one additional batch of writers on tabs 0 and 1.
  await Promise.all(
    pages.map((page) =>
      page.evaluate(() => {
        for (const client of window.clients.slice(0, 50)) client.capture = []
      })
    )
  )
  const start = performance.now()
  await Promise.all(
    pages.slice(0, 2).map((page, i) =>
      page.evaluate(
        (batch) => {
          for (const [n, data] of batch.entries())
            window.clients[50 + n].send(Uint8Array.from(data))
        },
        writes.slice(i * 10, i * 10 + 10)
      )
    )
  )
  await Promise.all(
    pages.map((page) =>
      page.waitForFunction(
        (count) => window.clients.slice(0, 50).every((client) => client.capture.length >= count),
        editors,
        { timeout: 20000 }
      )
    )
  )
  const elapsedMs = Math.round(performance.now() - start)
  for (const page of pages) {
    const inboxes = await page.evaluate(() =>
      window.clients.slice(0, 50).map((client) => client.capture)
    )
    assert.equal(inboxes.length, 50)
    for (const inbox of inboxes) assert.deepEqual(received(inbox), result)
  }
  process.stdout.write(
    JSON.stringify({ writers: editors, readers: 250, elapsedMs, matched: 250 }) + '\n'
  )
  return result
}
