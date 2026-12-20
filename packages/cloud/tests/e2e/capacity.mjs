import assert from 'node:assert/strict'

import { seed } from '#cloud-tests/helpers/capacity'
import {
  encodeRelayClientFrame,
  decodeRelayServerFrame,
  createRelayServerAssembler
} from '#cloud/contract'
import { accountSeats } from '#cloud/server/billing'
import { chromium } from '@playwright/test'

const { runtime, documentId, workspaceId, tickets, relay } = await seed()
const limit = 250
const hub = relay(undefined, limit)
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
    .values(users.map(({ userId }) => ({ userId, workspaceId, role: 'viewer' })))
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
        assert.equal(ticket.permission, 'view')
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
              window.clients.push(socket)
              const timer = setTimeout(() => reject(new Error('Admission timeout')), 15000)
              socket.onopen = () => socket.send(Uint8Array.from(bytes))
              socket.onmessage = () => {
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
    const result = await join(pages[(i / 10) % pages.length], users.slice(i, i + 10))
    assert.ok(
      result.every((r) => r === 'admitted'),
      JSON.stringify(result)
    )
  }
  assert.equal(peers.size, limit)
  assert.equal(await opened(), limit)
  process.stdout.write(
    '250 simultaneous read-only browser sockets in ' +
      Math.round(performance.now() - start) +
      ' ms\n'
  )
  assert.equal(await seats(), 1)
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
  assert.equal(await seats(), 1)
  await runtime.database
    .updateTable('workspaceMember')
    .set({ role: 'editor' })
    .where('workspaceId', '=', workspaceId)
    .where('userId', '=', users[2].userId)
    .execute()
  assert.equal(await seats(), 2)
  process.stdout.write(
    'Owner plus 250 viewers counted as one seat, promoting one viewer raised it to two\n'
  )
  process.stdout.write('251st refused, replacement joined and was revoked, 249 remain\n')
} finally {
  await browser?.close()
  server.stop(true)
  await hub.close()
  await runtime.close()
}
