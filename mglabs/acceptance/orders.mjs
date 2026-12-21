import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { encode } from 'js-base64'

import { forms } from '../forms.mjs'
import { flushOrder } from '../payload.mjs'
const dir = mkdtempSync(join(tmpdir(), 'mglabs-local-tls-'))
const key = join(dir, 'local.key')
const cert = join(dir, 'local.crt')
const token = crypto.randomUUID()
const secondKey = crypto.randomUUID()
const DEADLINE_MS = 12000 // Allow four seconds beyond the connector deadline for slow CI hosts.
let child, form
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
  child = Bun.spawn(['node', join(import.meta.dir, 'cms.mjs'), dir, process.argv[2]], {
    env: {
      ...process.env,
      TEST_SECOND_KEY: secondKey,
      TEST_ORDER_KEY: token,
      PAYLOAD_TELEMETRY_DISABLED: '1'
    },
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'inherit'
  })
  let origin
  for await (const chunk of child.stdout) {
    const port = new TextDecoder().decode(chunk).match(/READY (\d+)/)?.[1]
    if (port) {
      origin = 'https://127.0.0.1:' + port
      break
    }
  }
  assert.ok(origin)
  const db = join(dir, 'queue.sqlite')
  const config = {
    project: 'pilot',
    release: 'r1',
    mode: 'published',
    enabled: true,
    acceptOrders: true,
    payload: 'orders'
  }
  form = forms(
    db,
    () => ({ config, plan: { title: 'Order', fields: ['Product'], button: 'Buy' } }),
    token,
    origin
  )
  const secretFile = join(dir, 'connector.key')
  const env = {
    MGLABS_PAYLOAD_ORIGIN: origin,
    MGLABS_PAYLOAD_ALLOWED_ORIGINS: JSON.stringify([origin]),
    MGLABS_PAYLOAD_KEY: token,
    MGLABS_PAYLOAD_SCOPE: 'pilot/published/r1/orders',
    MGLABS_PAYLOAD_AUTH: 'users'
  }
  const send = (url, init) => fetch(url, { ...init, tls: { ca: readFileSync(cert) } })
  const request = new Request(origin + '/orders/r1', {
    method: 'POST',
    body: new URLSearchParams({ f0: 'Sample' }),
    headers: { authorization: 'Basic ' + encode('pilot:' + token), origin }
  })
  assert.equal((await form.fetch(request)).status, 200)
  assert.equal(
    await flushOrder(db, config, { ...env, MGLABS_PAYLOAD_KEY: 'invalid' }, send),
    'pending'
  )
  assert.equal(
    await flushOrder(db, config, { ...env, MGLABS_PAYLOAD_KEY: secondKey }, send),
    'pending'
  )
  const url = origin + '/api/orders'
  assert.equal((await send(url, {})).ok, false)
  const mounted = { ...env, MGLABS_PAYLOAD_KEY: undefined, MGLABS_PAYLOAD_KEY_FILE: secretFile }
  await Bun.write(secretFile, secondKey)
  assert.equal(await flushOrder(db, config, mounted, send), 'pending')
  await Bun.write(secretFile, token)
  let status,
    expired = false
  assert.equal(
    await flushOrder(db, config, mounted, async (u, init) => {
      const result = await send(u, init)
      status = result.status
      await result.body?.cancel()
      // The CMS committed the order but the caller never receives its receipt.
      if (!init.signal.aborted)
        await new Promise((resolve, reject) => {
          const deadline = setTimeout(
            () => reject(new Error('Delivery did not time out')),
            DEADLINE_MS
          )
          init.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(deadline)
              resolve()
            },
            { once: true }
          )
        })
      expired = init.signal.aborted
      throw init.signal.reason
    }),
    'pending'
  )
  assert.equal(status, 201)
  assert.equal(expired, true)
  let checked = false
  assert.equal(
    await flushOrder(db, config, env, async (u, init) => {
      const result = await send(u, init)
      if (init.method !== 'GET') return result
      const found = await result.json()
      checked = found.totalDocs === 1
      found.docs[0].answers = ['Wrong product']
      return Response.json(found)
    }),
    'pending'
  )
  assert.ok(checked)
  assert.equal(await flushOrder(db, config, mounted, send), 'delivered')
  assert.equal(await flushOrder(db, config, env, send), 'empty')
  const { docs, totalDocs } = await (
    await send(url, { headers: { Authorization: 'users API-Key ' + token } })
  ).json()
  assert.equal(
    (await send(url, { headers: { Authorization: 'users API-Key ' + secondKey } })).ok,
    false
  )
  assert.equal(totalDocs, 1)
  assert.deepEqual(docs[0].answers, ['Sample'])
  const secondOrder = new Request(origin + '/orders/r1', {
    method: 'POST',
    body: new URLSearchParams({ f0: 'Coffee' }),
    headers: { authorization: 'Basic ' + encode('pilot:' + token), origin }
  })
  assert.equal((await form.fetch(secondOrder)).status, 200)
  assert.equal(await flushOrder(db, config, mounted, send), 'delivered')
  const all = await (
    await send(url, { headers: { Authorization: 'users API-Key ' + token } })
  ).json()
  assert.equal(all.totalDocs, 2)
  assert.deepEqual(all.docs.map((d) => d.answers).sort(), [['Coffee'], ['Sample']])
  assert.equal(new Set(all.docs.map((d) => d.submissionId)).size, 2)
  assert.equal(
    (
      await send(url + '/' + all.docs[0].id, {
        headers: { Authorization: 'users API-Key ' + secondKey }
      })
    ).ok,
    false
  )
  process.stdout.write(
    'Verified Payload REST, denied access, rotation, timeout and two distinct orders\n'
  )
} finally {
  form?.close()
  if (child) {
    child.stdin.end()
    await child.exited
  }
  rmSync(dir, { recursive: true, force: true })
}
