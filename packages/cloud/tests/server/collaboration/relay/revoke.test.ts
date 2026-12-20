import { expect, test } from 'bun:test'

import {
  connectTestClient,
  joinTestRelay,
  relayTicket,
  startTestRelay,
  until,
  user
} from '#cloud-tests/helpers/relay'
import { RELAY_CLOSE } from '#cloud/contract'

test('removing one author ends their live session and blocks rejoining with an existing ticket', async () => {
  const documentId = crypto.randomUUID()
  const principal = user('removed')
  let removed = false
  const { relay } = startTestRelay({
    async stillAllowed({ principal: actor }) {
      return !removed || (actor.kind === 'user' && actor.userId === 'retained')
    }
  })
  try {
    const first = await joinTestRelay(relay, documentId, { principal })
    const second = await joinTestRelay(relay, documentId, { principal: user('retained') })
    const token = await relayTicket({ documentId, principal, permission: 'edit' })
    removed = true
    await relay.recheckAccess()
    expect(first.closed?.code).toBe(RELAY_CLOSE.unauthorized)
    expect(second.closed).toBeNull()
    expect(second.frames).toContainEqual({ type: 'leave', peerId: first.peerId() ?? '' })
    const retry = connectTestClient((socket) => relay.connect(socket))
    retry.send({ type: 'auth', token })
    await until(() => retry.closed !== null)
    expect(retry.closed?.code).toBe(RELAY_CLOSE.unauthorized)
    const third = await joinTestRelay(relay, documentId, { principal: user('retained') })
    expect(second.frames).toContainEqual({ type: 'join', peerId: third.peerId() ?? '' })
  } finally {
    await relay.close()
  }
})
