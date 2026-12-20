import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { testApp, alice } from '#cloud-tests/integration/server/documents/revision-context'

import { repoPath } from '@open-pencil/test-support/paths'

// Real Cloud routes and PostgreSQL, isolated test actor. Receiver commits the first event
// but its acknowledgement is lost. A replacement worker must not create a second task.
const dir = mkdtempSync(join(tmpdir(), 'handoff-https-'))
const cert = join(dir, 'cert.pem'),
  key = join(dir, 'key.pem')
const session = 'session=' + crypto.randomUUID()
let actor = alice
const ctx = await testApp({ actor: () => actor })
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
  const tasks = new Map()
  let secret = crypto.randomUUID(),
    online = false,
    attempts = 0
  const ca = readFileSync(cert)
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    tls: { cert: ca, key: readFileSync(key) },
    async fetch(request) {
      if (new URL(request.url).pathname !== '/receive') {
        if (request.headers.get('cookie') !== session) return new Response(null, { status: 401 })
        return ctx.app.fetch(request)
      }
      const body = await request.text()
      const signature = createHmac('sha256', secret)
        .update(request.headers.get('x-mglabs-timestamp') + '.' + body)
        .digest('hex')
      if (
        request.headers.has('cookie') ||
        request.headers.has('authorization') ||
        signature !== request.headers.get('x-mglabs-signature')
      )
        return new Response(null, { status: 403 })
      const event = JSON.parse(body)
      assert.equal(event.id, request.headers.get('idempotency-key'))
      assert.equal(event.actor, undefined)
      attempts++
      tasks.set(event.id, event.type)
      return new Response(null, { status: online ? 204 : 503 })
    }
  })
  const origin = server.url.origin
  const route = {
    workspaceId: ctx.workspaceId,
    documentId: ctx.documentId,
    connection: crypto.randomUUID(),
    receiver: origin + '/receive'
  }
  const settings = join(dir, 'route.json')
  writeFileSync(settings, JSON.stringify(route))
  async function run(args, code = 0, signer = secret) {
    const child = Bun.spawn(
      [
        process.execPath,
        repoPath('mglabs', 'handoff-delivery.mjs'),
        settings,
        join(dir, 'queue.sqlite'),
        ...args
      ],
      {
        stdout: 'pipe',
        stderr: 'pipe',
        env: {
          ...process.env,
          NODE_EXTRA_CA_CERTS: cert,
          MGLABS_RECEIVER_SECRET: signer,
          MGLABS_CLOUD_ORIGIN: origin,
          MGLABS_CLOUD_COOKIE: session
        }
      }
    )
    const [status, result, error] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text()
    ])
    assert.equal(status, code, error.slice(-340))
    return result.trim()
  }
  const params = { documentId: ctx.documentId }
  const body = { layerId: '1:7', revisionId: await ctx.save(), expectedToken: null }
  const { baseline } = await ctx.api.versions.setBaseline({ params, body })
  assert.match(await run(['--sync'], 1), /received":1.*\nretry$/)
  assert.equal(tasks.size, 1)
  const id = JSON.parse(await run(['--journal']))[0].id
  await ctx.api.versions.setBaseline({
    params,
    body: { ...body, expectedToken: baseline.token, revisionId: null }
  })
  online = true
  const retired = secret
  secret = crypto.randomUUID()
  await run(['--retry', id])
  assert.match(await run(['--sync'], 1, retired), /received":1.*\nretry$/)
  await run(['--retry', id])
  assert.equal(await run([]), 'sent')
  assert.equal(await run([]), 'sent')
  assert.match(await run(['--sync']), /received":0.*\nidle$/)
  assert.deepEqual([...tasks.values()], ['baseline.set', 'baseline.cleared'])
  assert.equal(attempts, 3)
  actor = { userId: 'visitor', email: 'visitor@example.org', name: 'Visitor' }
  await run(['--sync'], 1)
  assert.equal(await run([], 1), 'disabled')
  process.stdout.write(
    'Cloud HTTPS: two ordered approvals, one replay, key rotation and access withdrawal verified\n'
  )
} finally {
  await server?.stop(true)

  await ctx.runtime.close()
  rmSync(dir, { recursive: true, force: true })
}
