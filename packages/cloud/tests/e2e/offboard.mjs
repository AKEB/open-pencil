// Run with Bun. Keep the runtime's normal revalidation timer and real TCP sockets.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'

import { seed, authSecret } from '#cloud-tests/helpers/capacity'
import { until } from '#cloud-tests/helpers/relay'
import { decodeRelayServerFrame, encodeRelayClientFrame, RELAY_PATH } from '#cloud/contract'
import { attachCollaborationRelay } from '#cloud/runtime/node'
import { listen } from '#cloud/runtime/node/listen'
import { scimDirectory } from '#cloud/runtime/node/scim'
import { createBetterAuthAdapter, parseCloudServerConfig } from '#cloud/server'
import * as Y from 'yjs'

import { COLLAB_ACTIONS } from '@open-pencil/collab'

const { runtime, documentId, workspaceId, tickets, relay } = await seed()
const config = parseCloudServerConfig({
  deployment: 'self-hosted',
  publicURL: 'https://cloud.example.com',
  databaseURL: 'postgresql://test:test@localhost/test',
  authSecret,
  enrollmentMode: 'open',
  s3Endpoint: 'https://objects.example.com',
  s3Region: 'us-east-1',
  s3Bucket: 'openpencil',
  s3AccessKeyId: 'test',
  s3SecretAccessKey: 'test-secret'
})
const key = crypto.randomUUID()
const directory = scimDirectory(
  runtime.database,
  [{ workspaceId, value: 'design', role: 'editor', viewerValue: 'review' }],
  ['studio.example'],
  async () => key
)
const scim = await listen(directory, 0, '127.0.0.1')
const server = createServer()
const attached = attachCollaborationRelay(server, relay(), 1048576)
const sockets = []
const timeout = setTimeout(() => {
  throw new Error('Offboarding test exceeded 145 seconds')
}, 145000)
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const auth = createBetterAuthAdapter(config, runtime.database, undefined, { proxySSO: true })
  const login = () =>
    auth.signInFromProxy(new Headers(), { login: 'ada', email: 'ada@studio.example' })
  const response = await login()
  const cookie = new Headers({ cookie: response.headers.getSetCookie().at(0).split(';')[0] })
  const desktop = new Headers({
    cookie: (await login()).headers.getSetCookie().at(0).split(';')[0]
  })
  assert.notEqual(desktop.get('cookie'), cookie.get('cookie'))
  const employee = await auth.resolveSession(cookie)
  assert.ok(employee)
  const patch = async (path, value, endpoint = scim) => {
    const res = await fetch(
      'http://127.0.0.1:' + endpoint.url.port + '/scim/v2/Users/' + employee.userId,
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer ' + key, 'Content-Type': 'application/scim+json' },
        body: JSON.stringify({
          schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
          Operations: [{ op: 'replace', path, value }]
        })
      }
    )
    assert.equal(res.status, 204)
  }
  await patch('roles', [{ value: 'design' }])
  async function open(ticket) {
    const socket = new WebSocket('ws://127.0.0.1:' + server.address().port + RELAY_PATH)
    sockets.push(socket)
    socket.binaryType = 'arraybuffer'
    const frames = []
    socket.onmessage = ({ data }) => frames.push(decodeRelayServerFrame(new Uint8Array(data)))
    await once(socket, 'open')
    socket.send(encodeRelayClientFrame({ type: 'auth', token: ticket.token }))
    await until(
      () => frames.some((f) => f?.type === 'welcome') || socket.readyState === WebSocket.CLOSED,
      5000
    )
    return { socket, frames }
  }
  const editor = await tickets.issueUserTicket(employee, documentId)
  assert.equal(editor.permission, 'edit')
  const colleague = await tickets.issueUserTicket(
    { userId: 'owner', name: 'Lead', email: 'lead@studio.example' },
    documentId
  )
  const viewer = await tickets.issueUserTicket(
    { userId: 'viewer', name: 'Reviewer', email: 'viewer@studio.example' },
    documentId
  )
  const [ada, lead, review] = await Promise.all([editor, colleague, viewer].map(open))
  for (const { socket } of [ada, lead, review]) assert.equal(socket.readyState, WebSocket.OPEN)
  const second = await open(
    await tickets.issueUserTicket(await auth.resolveSession(desktop), documentId)
  )
  assert.equal(second.socket.readyState, WebSocket.OPEN)
  const transfer = performance.now()
  for (let i = 0; i < 2; i++) await patch('roles', [{ value: 'review' }])
  const downgraded = await tickets.issueUserTicket(employee, documentId)
  assert.equal(downgraded.permission, 'view')
  await until(() => [ada, second].every((c) => c.socket.readyState === WebSocket.CLOSED), 60000)
  const transferMs = Math.ceil(performance.now() - transfer)
  const reader = await open(downgraded)
  assert.equal(reader.socket.readyState, WebSocket.OPEN)
  const started = performance.now()
  await patch('active', false)
  await patch('active', false)
  await until(() => reader.socket.readyState === WebSocket.CLOSED, 60000)
  const elapsed = Math.ceil(performance.now() - started)
  assert.ok(elapsed <= 60000)
  assert.equal(await auth.resolveSession(desktop), null)
  assert.equal(await auth.resolveSession(cookie), null)
  assert.equal((await login()).status, 403)
  await assert.rejects(tickets.issueUserTicket(employee, documentId))
  const stale = await open(editor)
  assert.equal(stale.socket.readyState, WebSocket.CLOSED)
  assert.ok(!stale.frames.some((f) => f?.type === 'welcome'))
  const order = new Y.Doc()
  order.getMap('order').set('price', 149)
  lead.socket.send(
    encodeRelayClientFrame({
      type: 'message',
      namespace: COLLAB_ACTIONS.yjsUpdate,
      target: null,
      payload: Y.encodeStateAsUpdateV2(order)
    })
  )
  const update = () =>
    review.frames.find((f) => f?.type === 'message' && f.namespace === COLLAB_ACTIONS.yjsUpdate)
  await until(() => !!update(), 5000)
  const copy = new Y.Doc()
  Y.applyUpdateV2(copy, update().payload)
  assert.equal(copy.getMap('order').get('price'), 149)
  copy.destroy()
  order.destroy()
  process.stdout.write(
    JSON.stringify({
      transferMs,
      sessions: 2,
      revocationMs: elapsed,
      reentry: false,
      oldTicketAccepted: false,
      remainingPrice: 149
    }) + '\n'
  )
} finally {
  clearTimeout(timeout)
  for (const s of sockets) s.close()
  await attached.close()
  server.close()

  await scim.close()
  await runtime.close()
}
