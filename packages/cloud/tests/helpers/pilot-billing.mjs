import assert from 'node:assert/strict'

import { createServicesDatabase, migrateServicesDatabase } from '#cloud/services'
import { reserveBudget } from '#cloud/services/budget'
import { holdGeneration } from '#cloud/services/hold'
import { reconcileUsage } from '#cloud/services/reconcile'
import { PostgresDialect } from 'kysely'
import { Pool } from 'pg'

// Never point at a configured operator database. Each run gets an empty instance.
const name = 'ledger-' + crypto.randomUUID(),
  password = crypto.randomUUID()
const start = Bun.spawn(
  [
    'podman',
    'run',
    '--pull=never',
    '--rm',
    '--name',
    name,
    '-e',
    'POSTGRES_PASSWORD',
    '-p',
    '127.0.0.1:29483:5432',
    'docker.io/library/postgres:17-alpine'
  ],
  { env: { ...process.env, POSTGRES_PASSWORD: password }, stdout: 'ignore', stderr: 'ignore' }
)
const clients = []
try {
  const connection = {
    host: '127.0.0.1',
    port: 29483,
    user: 'postgres',
    database: 'postgres',
    password,
    connectionTimeoutMillis: 2000
  }
  for (let i = 0; i < 2; i++)
    clients.push(
      createServicesDatabase(new PostgresDialect({ pool: new Pool({ ...connection, max: 1 }) }))
    )
  const [a, b] = clients
  for (let i = 0; i < 40; i++) {
    if (start.exitCode !== null) throw new Error('Temporary ledger failed to start')
    const ready = Bun.spawn(
      ['podman', 'exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'],
      { stdout: 'ignore', stderr: 'ignore' }
    )
    if ((await ready.exited) === 0) break
    await Bun.sleep(400)
  }
  await migrateServicesDatabase(a)
  const at = new Date('2020-04-30T23:59:59Z'),
    accountId = 'shop'
  const locks = await Promise.all(clients.map((db) => reserveBudget(db, accountId, at, 30000)))
  assert.equal(locks.filter((lease) => lease !== null).length, 1)
  const quote = {
    id: 'test',
    contextTokens: 1000000,
    creditsPerMillionInputTokens: 3000,
    creditsPerMillionOutputTokens: 15000
  }
  const claims = { sub: 'user', workspaceId: crypto.randomUUID(), accountId }
  const live = process.argv.includes('--ollama')
  if (live) quote.id = 'qwen3:latest'
  assert.equal(await holdGeneration(a, claims, quote, { max_tokens: 201 }, 3003, at), null)
  const request = { max_tokens: live ? 16 : 200 }
  const deposit = await holdGeneration(a, claims, quote, request, 3003, at)
  await Promise.all(locks.map((release) => release?.()))
  const line = {
    id: deposit.id,
    accountId,
    modelId: quote.id,
    inputTokens: 100,
    outputTokens: 60,
    receipt: 'test/2020-04/1'
  }
  if (live) {
    const response = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...request,
        model: quote.id,
        messages: [{ role: 'user', content: 'Reply OK /no_think' }]
      })
    })
    assert.equal(response.status, 200)
    const invoice = await response.json()
    line.inputTokens = invoice.usage.prompt_tokens
    line.outputTokens = invoice.usage.completion_tokens
    line.receipt = invoice.id
    assert.ok(line.inputTokens > 0 && line.outputTokens > 0 && line.outputTokens <= 16)
    console.warn('Ollama usage', line.inputTokens, line.outputTokens)
  }
  // Simulate loss of the response at the gateway. Only accounting has the provider record.
  const hold = await b.selectFrom('servicesUsage').selectAll().executeTakeFirstOrThrow()
  assert.equal(hold.pending, true)
  assert.ok(hold.credits <= 3003)
  await assert.rejects(
    reconcileUsage(b, { ...line, outputTokens: request.max_tokens + 1 }, true),
    /exceeds/
  )
  const settle = async () => {
    const worker = Bun.spawn([process.execPath, import.meta.dir + '/invoice-worker.mjs'], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'inherit'
    })
    worker.stdin.write(JSON.stringify({ connection, line }))
    worker.stdin.end()
    const status = await new Response(worker.stdout).text()
    assert.equal(await worker.exited, 0)
    return status
  }
  assert.deepEqual((await Promise.all([settle(), settle()])).sort(), ['settled', 'unchanged'])
  const rows = await b.selectFrom('servicesUsage').selectAll().execute()
  assert.equal(rows.length, 1)
  assert.equal(
    rows[0].credits,
    Math.ceil((line.inputTokens * 3000 + line.outputTokens * 15000) / 1000000)
  )
  assert.equal(rows[0].createdAt.toISOString(), at.toISOString())
  assert.equal(rows[0].pending, false)
  console.warn('PASS PostgreSQL: two pools, one lease and one invoice, original billing month')
} finally {
  await Promise.all(clients.map((db) => db.destroy()))
  if (start.exitCode === null)
    await Bun.spawn(['podman', 'stop', '-t', '5', name], { stdout: 'ignore' }).exited
  await start.exited
}
