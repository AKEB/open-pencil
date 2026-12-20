import { afterEach, describe, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:http'

import { until, memoryStateStore, relaySecret, relayTicket, user } from '#cloud-tests/helpers/relay'
import {
  decodeRelayServerFrame,
  encodeRelayClientFrame,
  RELAY_CLOSE,
  RELAY_HEARTBEAT,
  RELAY_PATH,
  type RelayServerFrame
} from '#cloud/contract'
import { attachCollaborationRelay } from '#cloud/runtime/node'
import { createCollaborationRelay } from '#cloud/server'
import * as Y from 'yjs'

import {
  COLLAB_ACTIONS,
  decodeRoomUpdate,
  MAX_COLLAB_MESSAGE_BYTES,
  RELAY_SERVER_PEER
} from '@open-pencil/collab'
import { expectDefined } from '@open-pencil/test-support/assert'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function listening(maximumMessageBytes = 1_048_576, maximumConnectionsPerRoom = 10) {
  const server: Server = createServer()
  const relay = createCollaborationRelay({
    authSecret: relaySecret,
    store: memoryStateStore().store,
    maximumMessageBytes,
    maximumConnectionsPerRoom
  })
  const attached = attachCollaborationRelay(server, relay, maximumMessageBytes)
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address')
  cleanups.push(async () => {
    await attached.close()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  })
  return `ws://127.0.0.1:${address.port}`
}

function open(url: string) {
  const socket = new WebSocket(url)
  socket.binaryType = 'arraybuffer'
  const frames: RelayServerFrame[] = []
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener('close', (event) => resolve(event.code))
  })
  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve())
    socket.addEventListener('error', () => reject(new Error('WebSocket failed')))
  })
  const welcomed = new Promise<RelayServerFrame>((resolve) => {
    socket.addEventListener('message', (event: MessageEvent<ArrayBuffer>) => {
      const frame = decodeRelayServerFrame(new Uint8Array(event.data))
      if (!frame) return
      frames.push(frame)
      if (frame.type === 'welcome') resolve(frame)
    })
  })
  return { socket, frames, opened, welcomed, closed }
}

describe('Node collaboration relay listener', () => {
  test('admits a ticket holder over a real WebSocket', async () => {
    const base = await listening()
    const client = open(`${base}${RELAY_PATH}`)
    cleanups.push(async () => client.socket.close())
    await client.opened
    const documentId = crypto.randomUUID()
    client.socket.send(
      encodeRelayClientFrame({
        type: 'auth',
        token: await relayTicket({ documentId, permission: 'edit', principal: user('alice') })
      })
    )
    expect(await client.welcomed).toMatchObject({ type: 'welcome', peers: ['server'] })
  })

  test('answers the heartbeat without taking it for a frame', async () => {
    const base = await listening()
    const client = open(`${base}${RELAY_PATH}`)
    cleanups.push(async () => client.socket.close())
    await client.opened
    const answer = new Promise<unknown>((resolve) => {
      client.socket.addEventListener('message', (event: MessageEvent<unknown>) => {
        if (typeof event.data === 'string') resolve(event.data)
      })
    })
    client.socket.send(RELAY_HEARTBEAT.ping)
    expect(await answer).toBe(RELAY_HEARTBEAT.pong)
    // The socket is still the relay's to admit.
    client.socket.send(
      encodeRelayClientFrame({
        type: 'auth',
        token: await relayTicket({
          documentId: crypto.randomUUID(),
          permission: 'edit',
          principal: user('alice')
        })
      })
    )
    expect(await client.welcomed).toMatchObject({ type: 'welcome' })
  })

  test('refuses upgrades on other paths', async () => {
    const base = await listening()
    const client = open(`${base}/elsewhere`)
    expect(client.opened).rejects.toThrow()
    await client.closed
  })

  test('closes sockets that send more than the message limit', async () => {
    const base = await listening(1_024)
    const client = open(`${base}${RELAY_PATH}`)
    await client.opened
    client.socket.send(new Uint8Array(4_096))
    // ws refuses the frame with 1009 under Node; Bun's ws ignores maxPayload and the relay refuses it.
    expect([1009, RELAY_CLOSE.messageTooLarge]).toContain(await client.closed)
  })
})

for (const size of [5, 20])
  test(
    'B77 · ' +
      size +
      ' editors converge after offline conflicts and replay, while a viewer cannot write',
    async () => {
      const base = await listening(1048576, 24)
      const documentId = crypto.randomUUID()
      const join = async (name: string, permission: 'edit' | 'view') => {
        const c = open(base + RELAY_PATH)
        cleanups.push(async () => c.socket.close())
        await c.opened
        c.socket.send(
          encodeRelayClientFrame({
            type: 'auth',
            token: await relayTicket({ documentId, permission, principal: user(name) })
          })
        )
        await c.welcomed
        return c
      }
      const editors = await Promise.all(
        Array.from({ length: size }, (_, i) => join('author' + i, 'edit'))
      )
      function update(i: number) {
        const local = new Y.Doc()
        local.getMap('layout').set('colour', i)
        local.getMap('order').set('line' + i, i)
        const payload = Y.encodeStateAsUpdateV2(local)
        local.destroy()
        return encodeRelayClientFrame({
          type: 'message',
          namespace: COLLAB_ACTIONS.yjsUpdate,
          target: null,
          payload
        })
      }
      const pending = editors.map((_, i) => update(i))
      for (const [i, editor] of editors.entries()) {
        if (i % 2) {
          editor.socket.close()
          await editor.closed
        } else editor.socket.send(expectDefined(pending[i]))
      }
      for (let i = size - 1; i > 0; i--) {
        if (i % 2 === 0) continue
        const back = await join('author' + i, 'edit')
        editors[i] = back
        back.socket.send(expectDefined(pending[i]))
        back.socket.send(expectDefined(pending[i]))
      }
      const count = () =>
        editors[0]?.frames.filter(
          (f) => f.type === 'message' && f.namespace === COLLAB_ACTIONS.yjsUpdate
        ).length ?? 0
      await until(() => count() >= size - 1, 2000)
      const viewer = await join('reviewer', 'view')
      viewer.socket.send(update(99))
      const states = await Promise.all(
        [...editors, viewer].map(async (client) => {
          const result = new Y.Doc()
          client.socket.send(
            encodeRelayClientFrame({
              type: 'message',
              namespace: COLLAB_ACTIONS.syncStep1,
              target: RELAY_SERVER_PEER,
              payload: Y.encodeStateVector(result)
            })
          )
          const reply = () =>
            client.frames.find(
              (f) => f.type === 'message' && f.namespace === COLLAB_ACTIONS.syncReply
            )
          await until(() => !!reply(), 2000)
          const frame = reply()
          if (frame?.type !== 'message') throw new Error('Missing order')
          const data = decodeRoomUpdate(frame.payload, {
            limit: MAX_COLLAB_MESSAGE_BYTES,
            compressed: true
          })
          if (!data) throw new Error('Unreadable response')
          Y.applyUpdateV2(result, data)
          expect(result.getMap('order').size).toBe(size)
          for (let i = 0; i < size; i++) expect(result.getMap('order').get('line' + i)).toBe(i)
          const colour = result.getMap('layout').get('colour')
          expect(colour).toBeLessThan(size)
          expect(result.getMap('order').has('line99')).toBe(false)
          result.destroy()
          return colour
        })
      )
      expect(new Set(states).size).toBe(1)
    },
    15000
  )
