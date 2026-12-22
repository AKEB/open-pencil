// Loopback only. Keep the model port private. No prompt or output is stored.
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import * as v from 'valibot'

import { rejectAttachments } from '../src/app/ai/models/attachments.ts'

const hash = (s) => createHash('sha256').update(s).digest('hex')
const account = v.strictObject({
  employee: v.pipe(v.string(), v.nonEmpty()),
  keyHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/))
})
const config = v.strictObject({
  users: v.pipe(v.array(account), v.minLength(1)),
  daily: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10000)),
  media: v.boolean(),
  model: v.pipe(v.string(), v.nonEmpty())
})
const chat = v.looseObject({
  model: v.string(),
  messages: v.array(v.looseObject({ role: v.string(), content: v.unknown() }))
})
export function modelGateway(db, settings, send = fetch) {
  const { users, daily, media, model } = v.parse(config, settings)
  const accounts = new Map(users.map((u) => [u.keyHash, u.employee]))
  if (accounts.size !== users.length) throw new Error('Duplicate API key')
  db.exec(
    'CREATE TABLE IF NOT EXISTS requests(employee TEXT,day TEXT,request TEXT,digest TEXT,PRIMARY KEY(employee,request));CREATE INDEX IF NOT EXISTS perday ON requests(employee,day)'
  )
  const reserve = db.transaction((employee, day, key, digest) => {
    const existing = db
      .query('SELECT digest FROM requests WHERE employee=? AND request=?')
      .get(employee, key)
    if (existing) return existing.digest === digest ? 409 : 422
    if (
      db.query('SELECT COUNT(*) as n FROM requests WHERE employee=? AND day=?').get(employee, day)
        .n >= daily
    )
      return 429
    db.query('INSERT INTO requests VALUES(?,?,?,?)').run(employee, day, key, digest)
    return 0
  })
  return async (request) => {
    const fail = (status) => new Response(null, { status })
    const auth = request.headers.get('authorization')
    const employee = auth?.startsWith('Bearer ') ? accounts.get(hash(auth.slice(7))) : null
    if (!employee) return fail(401)
    if (request.method === 'GET' && new URL(request.url).pathname === '/v1/usage') {
      const day = new Date().toISOString().slice(0, 10)
      const { n } = db
        .query('SELECT COUNT(*) AS n FROM requests WHERE employee=? AND day=?')
        .get(employee, day)
      return Response.json(
        { day, admitted: n, daily, remaining: Math.max(0, daily - n) },
        { headers: { 'Cache-Control': 'no-store' } }
      )
    }
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/v1/chat/completions')
      return fail(404)
    return forward(request, employee, fail)
  }
  async function forward(request, employee, fail) {
    const key = request.headers.get('idempotency-key') ?? crypto.randomUUID()
    if (!/^[\w-]{1,128}$/.test(key)) return fail(400)
    const body = await request.text()
    const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), chat), body)
    if (!parsed.success || parsed.output.model !== model) return fail(400)
    if (!media) {
      try {
        JSON.parse(body, rejectAttachments)
      } catch {
        return fail(403)
      }
      if (
        parsed.output.messages.some(
          (m) =>
            typeof m.content !== 'string' &&
            !(
              Array.isArray(m.content) &&
              m.content.every((p) =>
                v.is(v.strictObject({ type: v.literal('text'), text: v.string() }), p)
              )
            )
        )
      )
        return fail(403)
    }
    if (request.signal.aborted) return fail(408)
    const status = reserve.immediate(
      employee,
      new Date().toISOString().slice(0, 10),
      key,
      hash(body)
    )
    if (status) return fail(status)
    // Charge admitted requests, including upstream failures. Never issue a second generation on retry.
    try {
      const response = await send('http://127.0.0.1:11434/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        redirect: 'error',
        signal: request.signal
      })
      return new Response(response.body, {
        status: response.status,
        headers: {
          'Cache-Control': 'no-store',
          'Content-Type': response.headers.get('Content-Type') ?? 'application/json',
          'Idempotency-Key': key
        }
      })
    } catch {
      return fail(502)
    }
  }
}
if (import.meta.main) {
  process.umask(0o077)
  const [file, ledger] = process.argv.slice(2)
  if (!file || !ledger) throw new Error('Expected settings and ledger path')
  const db = new Database(ledger)
  const parse = () => v.parse(v.pipe(v.string(), v.parseJson(), config), readFileSync(file, 'utf8'))
  let settings = parse(),
    handler = modelGateway(db, settings)
  const reload = () => {
    const next = parse()
    if (JSON.stringify(next) !== JSON.stringify(settings)) {
      handler = modelGateway(db, next)
      settings = next
    }
    return handler
  }
  Bun.serve({
    hostname: '127.0.0.1',
    port: 11435,
    maxRequestBodySize: 8388608,
    fetch(request) {
      try {
        return reload()(request)
      } catch {
        return new Response(null, { status: 503 })
      }
    }
  })
}
