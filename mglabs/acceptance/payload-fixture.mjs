import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { encode } from 'js-base64'

import { forms } from '../forms.mjs'
import { flushOrder } from '../payload.mjs'

const dir = await mkdtemp(join(tmpdir(), 'payload-memory-'))
const db = join(dir, 'orders.sqlite')
const origin = 'https://orders.example.org'
const config = {
  project: 'pilot',
  release: 'r1',
  mode: 'published',
  enabled: true,
  acceptOrders: true,
  payload: 'orders'
}
const token = crypto.randomUUID()
const env = {
  MGLABS_PAYLOAD_ORIGIN: origin,
  MGLABS_PAYLOAD_ALLOWED_ORIGINS: JSON.stringify([origin]),
  MGLABS_PAYLOAD_KEY: token,
  MGLABS_PAYLOAD_SCOPE: 'pilot/published/r1/orders',
  MGLABS_PAYLOAD_AUTH: 'users'
}
const form = forms(
  db,
  () => ({ config, plan: { title: 'Order', fields: ['Product'], button: 'Buy' } }),
  token,
  origin
)
const orders = new Map()
let key = token,
  drop = true
async function provider(url, request) {
  const endpoint = new URL(url)
  assert.equal(endpoint.origin, origin)
  assert.equal(endpoint.pathname, '/api/orders')
  if (request.headers.Authorization !== 'users API-Key ' + key)
    return new Response(null, { status: 401 })
  if (request.method === 'GET') {
    const hit = orders.get(endpoint.searchParams.get('where[submissionId][equals]'))
    return Response.json({ docs: hit ? [hit] : [], totalDocs: hit ? 1 : 0 })
  }
  const data = JSON.parse(request.body)
  assert.equal(data.submissionId, request.headers['Idempotency-Key'])
  if (orders.has(data.submissionId)) return new Response(null, { status: 409 })
  orders.set(data.submissionId, data)
  if (drop) {
    drop = false
    throw new Error('Lost acknowledgement')
  }
  return new Response(null, { status: 201 })
}
async function place(product) {
  const response = await form.fetch(
    new Request(origin + '/orders/r1', {
      method: 'POST',
      body: new URLSearchParams({ f0: product }),
      headers: { authorization: 'Basic ' + encode('pilot:' + token), origin }
    })
  )
  assert.equal(response.status, 200)
}
try {
  await place('Coffee')
  const flush = () => flushOrder(db, config, env, provider)
  await assert.rejects(
    flushOrder(db, config, { ...env, MGLABS_PAYLOAD_ORIGIN: 'https://other.invalid' }, provider),
    /Unapproved/
  )
  assert.equal(orders.size, 0)
  assert.equal(await flush(), 'pending')
  assert.equal(orders.size, 1)
  assert.equal(await flush(), 'delivered')
  assert.equal(orders.size, 1)
  process.stdout.write('PASS F041 | a lost receipt after commit and a retry produce one order\n')
  await place('Tea')
  key = crypto.randomUUID()
  assert.equal(await flush(), 'pending')
  assert.equal(orders.size, 1)
  env.MGLABS_PAYLOAD_KEY = key
  assert.equal(await flush(), 'delivered')
  assert.deepEqual(
    [...orders.values()].map((o) => o.answers),
    [['Coffee'], ['Tea']]
  )
  process.stdout.write(
    'PASS F047 F052 | unlisted origin refused, old key denied, two distinct orders delivered to the approved collection\n'
  )
} finally {
  form.close()
  await rm(dir, { recursive: true, force: true })
}
