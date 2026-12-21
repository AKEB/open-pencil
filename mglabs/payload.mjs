const DELIVERY_TIMEOUT_MS = 8000
// Explicit, server-side connector for one approved form release. Never imported by the editor.
import { Database } from 'bun:sqlite'
import { readFileSync } from 'node:fs'

import * as v from 'valibot'

import { payloadCredential } from './credentials.mjs'
import { live, settings } from './forms.mjs'

// Keep the oldest submission at the head of the queue until the receiver confirms it.
// Separate rows preserve compatibility with existing form servers and expire after a crash.
function claim(db, scope, collection, owner) {
  db.run(
    'CREATE TABLE IF NOT EXISTS payload_claims(id TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL)'
  )
  return db
    .transaction(() => {
      const job = db
        .query(
          'SELECT * FROM payload_jobs WHERE scope=? AND collection=? AND sent IS NULL ORDER BY submitted,id LIMIT 1'
        )
        .get(scope, collection)
      if (!job) return 'empty'
      const now = Date.now()
      const { changes } = db
        .query(
          'INSERT INTO payload_claims VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,expires=excluded.expires WHERE expires<=?'
        )
        .run(job.id, owner, now + DELIVERY_TIMEOUT_MS * 4, now)
      return changes ? job : 'busy'
    })
    .immediate()
}

// A POST can commit before the acknowledgement reaches us. A collision alone is not a receipt.
async function confirmed(status, send, url, authorization, job) {
  if (status === 201) return true
  if (![400, 409].includes(status)) return false
  const query = new URL(url)
  query.searchParams.set('where[submissionId][equals]', job.id)
  query.searchParams.set('limit', '1')
  query.searchParams.set('depth', '0')
  const response = await send(query.href, {
    method: 'GET',
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    headers: { Authorization: authorization }
  })
  if (response.status !== 200) {
    await response.body?.cancel()
    return false
  }
  const { docs, totalDocs } = await response.json()
  if (totalDocs !== 1 || !Array.isArray(docs) || docs.length !== 1) return false
  const stored = docs[0]
  return (
    stored?.submissionId === job.id &&
    stored.scope === job.scope &&
    stored.submitted === job.submitted &&
    JSON.stringify(stored.answers) === JSON.stringify(JSON.parse(job.answers))
  )
}
function approvedRoute(env, scope, state) {
  const {
    MGLABS_PAYLOAD_ORIGIN: target,
    MGLABS_PAYLOAD_SCOPE: approved,
    MGLABS_PAYLOAD_AUTH: auth
  } = env
  const key = payloadCredential(env)
  if (
    !target ||
    !key ||
    !auth ||
    !/^[a-z0-9-]{1,48}$/.test(auth) ||
    scope + '/' + state.payload !== approved
  )
    throw new Error('Unapproved Payload route')
  const allow = env.MGLABS_PAYLOAD_ALLOWED_ORIGINS
  if (allow !== undefined) {
    const list = v.parse(
      v.pipe(v.string(), v.parseJson(), v.array(v.string()), v.maxLength(32)),
      allow
    )
    if (!list.includes(target)) throw new Error('Unapproved Payload origin')
  }
  const origin = new URL(target)
  if (origin.protocol !== 'https:' || origin.origin !== target)
    throw new Error('Expected an HTTPS origin')
  return { key, auth, target, allow, origin }
}
export async function flushOrder(file, config, env, send = fetch) {
  const state = v.parse(settings, config)
  if (!live(state) || !state.acceptOrders || state.mode !== 'published' || !state.payload)
    return 'disabled'
  const scope = state.project + '/published/' + state.release
  const { key, auth, target, allow, origin } = approvedRoute(env, scope, state)
  const db = new Database(file, { create: false })
  const owner = crypto.randomUUID()
  let active
  try {
    const job = claim(db, scope, state.payload, owner)
    if (typeof job === 'string') return job
    active = job.id
    const body = JSON.stringify({
      submissionId: job.id,
      scope,
      submitted: job.submitted,
      answers: JSON.parse(job.answers)
    })
    const url = origin.origin + '/api/' + state.payload
    const authorization = auth + ' API-Key ' + key
    const result = await send(url, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      body,
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
        'Idempotency-Key': job.id
      }
    })
    await result.body?.cancel()
    if (
      payloadCredential(env) !== key ||
      env.MGLABS_PAYLOAD_ALLOWED_ORIGINS !== allow ||
      env.MGLABS_PAYLOAD_ORIGIN !== target ||
      !live(state)
    )
      return 'pending'
    if (!(await confirmed(result.status, send, url, authorization, job))) return 'pending'
    const { changes } = db
      .query(
        'UPDATE payload_jobs SET sent=?,answers=? WHERE id=? AND sent IS NULL AND EXISTS(SELECT 1 FROM payload_claims WHERE id=? AND owner=?)'
      )
      .run(new Date().toISOString(), '[]', job.id, job.id, owner)
    return changes ? 'delivered' : 'pending'
  } catch {
    return 'pending'
  } finally {
    try {
      if (active) db.query('DELETE FROM payload_claims WHERE id=? AND owner=?').run(active, owner)
    } finally {
      db.close()
    }
  }
}
if (import.meta.main) {
  const [config, file] = process.argv.slice(2)
  const status = await flushOrder(file, JSON.parse(readFileSync(config, 'utf8')), process.env)
  process.stdout.write(String(status) + '\n')
  if (status === 'pending') process.exitCode = 1
}
