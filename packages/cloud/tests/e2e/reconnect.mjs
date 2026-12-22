import assert from 'node:assert/strict'

import { seed } from '#cloud-tests/helpers/capacity'
// The transport is in memory. Authentication, account seats and the persistent relay use the real services.
import { until } from '#cloud-tests/helpers/relay'
import {
  encodeRelayClientFrame,
  decodeRelayServerFrame,
  createRelayServerAssembler
} from '#cloud/contract'
import { accountSeats } from '#cloud/server/billing'
import * as Y from 'yjs'

import { COLLAB_ACTIONS, RELAY_SERVER_PEER, decodeRoomUpdate } from '@open-pencil/collab'

const { runtime, documentId, workspaceId, tickets, relay } = await seed()

const authors = 20,
  viewers = 250,
  limit = viewers + authors
let hub = relay(undefined, limit)
async function open(user) {
  const ticket = await tickets.issueUserTicket(user, documentId)
  const session = { ready: false, closed: false, frames: [] }
  const assembly = createRelayServerAssembler(() => 1048576)
  const peer = hub.connect({
    send(bytes) {
      const packet = assembly.push(bytes)
      if (packet.type !== 'frame') return
      const frame = decodeRelayServerFrame(packet.data)
      if (frame.type === 'welcome') session.ready = true
      if (
        frame.type === 'message' &&
        [COLLAB_ACTIONS.syncReply, COLLAB_ACTIONS.yjsUpdate].includes(frame.namespace)
      )
        session.frames.push(bytes)
    },
    close(code, reason) {
      session.closed = true
      session.reason = reason
    }
  })
  peer.receive(encodeRelayClientFrame({ type: 'auth', token: ticket.token }))
  await until(() => session.ready || session.closed, 15000)
  return { ...session, peer }
}
try {
  const users = Array.from({ length: limit + 1 }, (_, n) => ({
    userId: 'order-' + n,
    email: 'qa' + n + '@example.org',
    name: 'Pilot ' + n
  }))
  await runtime.database
    .insertInto('workspaceMember')
    .values(
      users.map(({ userId }, n) => ({
        userId,
        workspaceId,
        role: n < authors ? 'editor' : 'viewer'
      }))
    )
    .execute()
  const clients = []
  const samples = []
  for (let i = 0; i < limit; i += 10) {
    const start = performance.now()
    for (const client of await Promise.all(users.slice(i, i + 10).map(open))) clients.push(client)
    samples.push(performance.now() - start)
  }
  assert.equal(await accountSeats(runtime.database, 'owner'), authors + 1)
  assert.ok(clients.every((c) => c.ready))
  assert.match((await open(users[limit])).reason, /full/)
  const changes = Array.from({ length: authors }, (_, n) => {
    const order = new Y.Doc()
    order.getMap('order').set('page' + n, 100 + n)
    const payload = Y.encodeStateAsUpdateV2(order)
    order.destroy()
    return encodeRelayClientFrame({
      type: 'message',
      namespace: COLLAB_ACTIONS.yjsUpdate,
      target: null,
      payload
    })
  })
  const expected = Object.fromEntries(changes.map((_, i) => ['page' + i, 100 + i]))
  clients[0].peer.closed()
  const start = performance.now()
  for (let i = 1; i < authors; i++) clients[i].peer.receive(changes[i])
  const back = await open(users[0])
  assert.ok(back.ready)
  back.peer.receive(changes[0])
  back.peer.receive(changes[0])
  const readers = clients.slice(authors)
  await until(() => readers.every((c) => c.frames.length >= authors), 20000)
  const broadcastMs = performance.now() - start
  for (const reader of readers) assert.deepEqual(received(reader.frames), expected)
  await hub.close()
  hub = relay(undefined, limit)
  const restored = await open(users[authors])
  const empty = new Y.Doc()
  restored.peer.receive(
    encodeRelayClientFrame({
      type: 'message',
      namespace: COLLAB_ACTIONS.syncStep1,
      target: RELAY_SERVER_PEER,
      payload: Y.encodeStateVector(empty)
    })
  )
  empty.destroy()
  await until(() => restored.frames.length > 0, 10000)
  assert.deepEqual(received(restored.frames, true), expected)
  process.stdout.write(
    JSON.stringify({
      authors,
      viewers,
      transport: 'in-memory',
      batch10p95: samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1],
      broadcastMs,
      restored: true,
      overflowRejected: true
    }) + '\n'
  )
} finally {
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
