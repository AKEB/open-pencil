import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
// Local end-to-end verification. Only the temporary public certificate is trusted by these clients.
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { zipSync, strToU8 } from 'fflate'
import { encode, toUint8Array } from 'js-base64'

import { SceneGraph } from '@open-pencil/scene-graph'

import { forms } from '../forms.mjs'
import { deliveryQueue } from '../handoff-delivery.mjs'
import { hosting } from '../hosting.mjs'
import { flushOrder } from '../payload.mjs'
import { sites } from '../site.mjs'
import { publisher } from '../site/publisher.mjs'
import { variablesAPI } from '../variables-api.mjs'

const dir = mkdtempSync(join(tmpdir(), 'mglabs-local-tls-'))
const key = join(dir, 'local.key')
const cert = join(dir, 'local.crt')
const token = crypto.randomUUID()
let service
let server
try {
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1'
    ],
    { stdio: 'ignore' }
  )
  const { tls } = hosting(443, '127.0.0.1', { MGLABS_TLS_KEY: key, MGLABS_TLS_CERT: cert }).server
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    tls,
    fetch: (request) => service.fetch(request)
  })
  const { host, origin } = server.url
  const request = (path, opts = {}) =>
    fetch(origin + path, { ...opts, redirect: 'manual', tls: { ca: readFileSync(cert) } })
  const file = join(dir, 'publisher')
  const writer = crypto.randomUUID()
  writeFileSync(file, writer, { mode: 0o600 })
  const editor = 'https://studio.example'
  service = sites(':memory:', host, Date.now, undefined, publisher(editor, file))
  const png = toUint8Array(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  )
  const version = await service.publish(
    zipSync(
      { 'index.html': strToU8('<title>Holiday</title>'), 'index-desktop.png': png },
      { level: 0 }
    )
  )
  const path = (await request('/')).headers.get('location')
  assert.equal(path, '/v/' + version + '/index.html')
  assert.match(await (await request(path)).text(), /Holiday/)
  const headersForEditor = { authorization: 'Bearer ' + writer, origin: editor }
  const check = (headers) => request('/_publish', { headers })
  assert.equal((await check({ ...headersForEditor, origin: 'https://other.example' })).status, 403)
  assert.equal((await check({ ...headersForEditor, authorization: 'Bearer ' + token })).status, 403)
  assert.equal((await (await check(headersForEditor)).json()).version, version)
  const send = () =>
    request('/_publish', {
      method: 'POST',
      headers: { ...headersForEditor, 'if-match': version, 'content-type': 'application/zip' },
      body: zipSync(
        {
          'index.html': strToU8('<title>Booking</title>'),
          'index-desktop.png': png,
          'index-mobile.png': png
        },
        { level: 0 }
      )
    })
  const published = await send()
  assert.equal(published.status, 200)
  assert.equal(published.headers.get('access-control-allow-origin'), editor)
  assert.equal((await send()).status, 409)
  const live = (await request('/')).headers.get('location')
  assert.match(await (await request(live)).text(), /Booking/)
  service.activate(version)
  assert.equal((await request('/')).headers.get('location'), path)
  writeFileSync(file, crypto.randomUUID())
  assert.equal((await check(headersForEditor)).status, 403)
  process.stdout.write(
    'Verified TLS editor publishing, stale update refusal, token rotation and rollback\n'
  )
  await service.protect(token, 1)
  const direct = path.replace('index.html', 'index-desktop.png')
  assert.equal((await request(direct)).status, 401)
  const protectedRequest = { headers: { authorization: 'Basic ' + encode('pilot:' + token) } }
  assert.equal((await request(direct, protectedRequest)).status, 200)
  service.revoke()
  assert.equal((await request(path, protectedRequest)).status, 404)
  service.close()
  const config = {
    project: 'shop',
    mode: 'published',
    release: 'one',
    enabled: true,
    acceptOrders: true,
    payload: 'orders'
  }
  const orders = join(dir, 'orders.db')
  service = forms(
    orders,
    () => ({ config, plan: { title: 'Buy', fields: ['Item'], button: 'OK' } }),
    token,
    origin
  )
  assert.equal((await request('/')).status, 401)
  const headers = { authorization: 'Basic ' + encode('pilot:' + token) }
  const form = await (await request('/', { headers })).text()
  const submission = form.match(/name="submission" value="([^"]+)"/)?.[1]
  assert.ok(submission)
  const submit = (from) =>
    request('/orders/one', {
      method: 'POST',
      headers: { ...headers, origin: from },
      body: new URLSearchParams({ submission, f0: 'Ticket' })
    })
  assert.equal((await submit('https://other.invalid')).status, 403)
  assert.equal((await submit(origin)).status, 200)
  assert.equal((await submit(origin)).status, 200)
  process.stdout.write('Verified HTTPS site, revocation, order origin and retry\n')
  service.close()
  const route = {
    connection: crypto.randomUUID(),
    receiver: origin + '/receive',
    workspaceId: crypto.randomUUID(),
    documentId: crypto.randomUUID()
  }
  const queue = deliveryQueue(':memory:', route)
  const event = {
    sequence: 7,
    id: crypto.randomUUID(),
    layerId: '3:4',
    workspaceId: route.workspaceId,
    documentId: route.documentId,
    revisionId: null,
    type: 'baseline.cleared',
    actor: 'private'
  }
  const delivered = [],
    purchases = []
  service = {
    close: () => queue.close(),
    async fetch(req) {
      const url = new URL(req.url)
      if (
        url.pathname === '/api/orders' &&
        req.headers.get('authorization') === 'users API-Key ' + token
      ) {
        const order = await req.json()
        if (order.submissionId !== req.headers.get('idempotency-key'))
          return new Response(null, { status: 400 })
        purchases.push(order)
        return Response.json({ doc: { id: order.submissionId } }, { status: 201 })
      }
      if (
        url.pathname === '/api/v1/documents/' + route.documentId + '/handoff-events' &&
        req.headers.get('cookie') === 'session=' + token
      ) {
        return Response.json({
          version: 1,
          items: url.searchParams.get('after') === '0' ? [event] : [],
          next: 7,
          more: false
        })
      }
      if (
        url.pathname !== '/receive' ||
        req.headers.has('cookie') ||
        req.headers.get('idempotency-key') !== event.id
      )
        return new Response(null, { status: 403 })
      const body = await req.text()
      const signature = createHmac('sha256', token)
        .update(req.headers.get('x-mglabs-timestamp') + '.' + body)
        .digest('hex')
      if (signature !== req.headers.get('x-mglabs-signature'))
        return new Response(null, { status: 400 })
      delivered.push(JSON.parse(body))
      return new Response(null, { status: 204 })
    }
  }
  const trusted = (url, options) => fetch(url, { ...options, tls: { ca: readFileSync(cert) } })
  const endpoint = {
    MGLABS_PAYLOAD_ORIGIN: origin,
    MGLABS_PAYLOAD_ALLOWED_ORIGINS: JSON.stringify([origin]),
    MGLABS_PAYLOAD_SCOPE: 'shop/published/one/orders',
    MGLABS_PAYLOAD_KEY: token,
    MGLABS_PAYLOAD_AUTH: 'users'
  }
  for (const expected of ['delivered', 'empty'])
    assert.equal(await flushOrder(orders, config, endpoint, trusted), expected)
  assert.equal(purchases.length, 1)
  assert.deepEqual(purchases[0].answers, ['Ticket'])
  process.stdout.write('Verified HTTPS form to Payload-compatible receiver\n')
  for (const result of ['sent', 'idle']) {
    await queue.pull(origin, 'session=' + token, trusted)
    assert.equal(await queue.sendNext(token, trusted), result)
  }
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].id, event.id)
  assert.equal('actor' in delivered[0], false)
  process.stdout.write('Verified TLS feed, signed receiver, privacy and cursor replay\n')
  service.close()
  const graph = new SceneGraph()
  const collection = graph.createCollection('Theme')
  graph.createVariable('Gap', 'FLOAT', collection.id, 8)
  const api = variablesAPI(graph, ['Theme'], origin, () => token)
  service = { fetch: api.fetch }
  const url = '/api/v1/variables'
  assert.equal((await request(url)).status, 401)
  const snapshot = await request(url, { headers: { authorization: 'Bearer ' + token } })
  assert.equal((await snapshot.json()).variables[0].name, 'Gap')
  process.stdout.write('Verified HTTPS variable snapshot\n')
} finally {
  await server?.stop(true)
  service?.close?.()
  rmSync(dir, { recursive: true, force: true })
}
