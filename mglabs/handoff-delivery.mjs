const DELIVERY_TIMEOUT_MS = 10000
// Operator-run outbox for approved internal HTTPS receivers. Not started by editor or Cloud.
import { Database } from 'bun:sqlite'
import { createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import * as v from 'valibot'

const id = v.pipe(v.string(), v.uuid())
const routeSchema = v.strictObject({
  documentId: id,
  workspaceId: id,
  receiver: v.pipe(v.string(), v.url()),
  connection: id
})
const eventSchema = v.object({
  id,
  documentId: id,
  workspaceId: id,
  layerId: v.pipe(v.string(), v.maxLength(256)),
  revisionId: v.nullable(id),
  type: v.picklist(['baseline.set', 'baseline.cleared'])
})
const sequence = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2147483647))
const pageSchema = v.object({
  version: v.literal(1),
  items: v.pipe(v.array(v.object({ ...eventSchema.entries, sequence })), v.maxLength(100)),
  next: sequence,
  more: v.boolean()
})
export function deliveryQueue(path, settings) {
  const route = v.parse(routeSchema, settings)
  const url = new URL(route.receiver)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('Expected a private HTTPS receiver')
  const db = new Database(path)
  db.exec(
    'CREATE TABLE IF NOT EXISTS events(connection TEXT, id TEXT, scope TEXT NOT NULL, body TEXT NOT NULL, attempts INTEGER DEFAULT 0, next INTEGER DEFAULT 0, sent INTEGER, PRIMARY KEY(connection,id))'
  )
  db.exec('CREATE TABLE IF NOT EXISTS disconnected(connection TEXT PRIMARY KEY)')
  db.exec(
    "CREATE INDEX IF NOT EXISTS events_pending_layer ON events(connection,scope,json_extract(body,'$.layerId')) WHERE sent IS NULL"
  )
  db.exec(
    'CREATE TABLE IF NOT EXISTS feed(connection TEXT,scope TEXT,origin TEXT,seq INTEGER NOT NULL,PRIMARY KEY(connection,scope,origin))'
  )
  const disabled = () =>
    Boolean(db.query('SELECT 1 FROM disconnected WHERE connection=?').get(route.connection))
  const scope = JSON.stringify([route.workspaceId, route.documentId, url.href])
  return {
    close: () => db.close(),
    journal() {
      return db
        .query(
          'SELECT id,attempts,next,sent FROM events WHERE connection=? AND scope=? ORDER BY rowid DESC LIMIT 100'
        )
        .all(route.connection, scope)
    },
    disconnect() {
      db.query('INSERT OR IGNORE INTO disconnected(connection) VALUES(?)').run(route.connection)
    },
    enqueue(input) {
      if (disabled()) throw new Error('Connection disabled')
      const event = v.parse(eventSchema, input)
      if (event.documentId !== route.documentId || event.workspaceId !== route.workspaceId)
        throw new Error('Wrong destination')
      if ((event.type === 'baseline.set') !== (event.revisionId !== null))
        throw new Error('Invalid event')
      const body = JSON.stringify(event)
      db.query('INSERT OR IGNORE INTO events(connection,id,scope,body) VALUES(?,?,?,?)').run(
        route.connection,
        event.id,
        scope,
        body
      )
      const old = db
        .query('SELECT scope,body FROM events WHERE connection=? AND id=?')
        .get(route.connection, event.id)
      if (old.scope !== scope || old.body !== body) throw new Error('Conflicting delivery')
    },
    async pull(source, cookie, request = fetch) {
      if (disabled()) throw new Error('Connection disabled')
      const origin = new URL(source)
      if (
        origin.protocol !== 'https:' ||
        origin.origin !== source ||
        !cookie ||
        /[\r\n]/.test(cookie)
      )
        throw new Error('Expected Cloud origin and session')
      const key = [route.connection, scope, source]
      const cursor = () =>
        db.query('SELECT seq FROM feed WHERE connection=? AND scope=? AND origin=?').get(...key)
          ?.seq ?? 0
      const after = cursor()
      const response = await request(
        source +
          '/api/v1/documents/' +
          route.documentId +
          '/handoff-events?after=' +
          after +
          '&limit=100',
        { headers: { cookie }, redirect: 'error', signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS) }
      )
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) this.disconnect()
        await response.body?.cancel()
        throw new Error('Cloud returned ' + response.status)
      }
      const page = v.parse(pageSchema, await response.json())
      return db
        .transaction(() => {
          if (disabled() || cursor() !== after) throw new Error('Stale feed request')
          let seq = after
          for (const item of page.items) {
            if (item.sequence <= seq) throw new Error('Events out of order')
            this.enqueue(item)
            seq = item.sequence
          }
          if (seq !== page.next || (page.more && seq === after)) throw new Error('Invalid cursor')
          db.query('INSERT OR REPLACE INTO feed(connection,scope,origin,seq) VALUES(?,?,?,?)').run(
            ...key,
            seq
          )
          return { received: page.items.length, more: page.more }
        })
        .immediate()
    },
    retry(eventId) {
      if (disabled()) return 0
      return db
        .query(
          'UPDATE events SET next=0,attempts=0 WHERE connection=? AND scope=? AND id=? AND sent IS NULL'
        )
        .run(route.connection, scope, v.parse(id, eventId)).changes
    },
    async sendNext(secret, send = fetch, now = Date.now()) {
      if (!secret || secret.length < 32) throw new Error('Missing receiver signing key')
      const row = db
        .transaction(() => {
          if (disabled()) return 'disabled'
          const pending = db
            .query(
              `SELECT e.id,e.body,e.attempts,e.next FROM events AS e
 WHERE e.connection=? AND e.scope=? AND e.sent IS NULL AND e.next<=? AND e.attempts<10
 AND NOT EXISTS (SELECT 1 FROM events AS earlier WHERE earlier.connection=e.connection
 AND earlier.scope=e.scope AND earlier.sent IS NULL AND earlier.rowid<e.rowid
 AND json_extract(earlier.body,'$.layerId')=json_extract(e.body,'$.layerId'))
 ORDER BY e.rowid LIMIT 1`
            )
            .get(route.connection, scope, now)
          if (!pending) return
          db.query('UPDATE events SET next=?,attempts=attempts+1 WHERE connection=? AND id=?').run(
            now + Math.min(3600000, 30000 * 2 ** pending.attempts),
            route.connection,
            pending.id
          )
          return pending
        })
        .immediate()
      if (row === 'disabled') return 'disabled'
      if (!row) return 'idle'
      try {
        const signature = createHmac('sha256', secret)
          .update(String(now) + '.' + row.body)
          .digest('hex')
        const response = await send(url.href, {
          method: 'POST',
          body: row.body,
          redirect: 'error',
          signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
          headers: {
            'content-type': 'application/json',
            'idempotency-key': row.id,
            'x-mglabs-timestamp': String(now),
            'x-mglabs-signature': signature
          }
        })
        await response.body?.cancel()
        if (!response.ok) return 'retry'
        db.query('UPDATE events SET sent=? WHERE connection=? AND id=? AND scope=?').run(
          now,
          route.connection,
          row.id,
          scope
        )
        return 'sent'
      } catch {
        return 'retry'
      }
    }
  }
}
if (import.meta.main) {
  const [settings, path, batch] = process.argv.slice(2)
  const config = JSON.parse(await readFile(settings, 'utf8'))
  const queue = deliveryQueue(path, config)
  try {
    if (batch === '--journal') process.stdout.write(JSON.stringify(queue.journal()) + '\n')
    else if (batch === '--disconnect') queue.disconnect()
    else if (batch === '--retry') {
      if (!queue.retry(process.argv[5])) throw new Error('No pending event for active connection')
    } else {
      if (batch === '--sync') {
        const result = await queue.pull(
          process.env.MGLABS_CLOUD_ORIGIN,
          process.env.MGLABS_CLOUD_COOKIE
        )
        process.stdout.write(JSON.stringify(result) + '\n')
      } else if (batch) {
        const parsed = JSON.parse(await readFile(batch, 'utf8'))
        for (const event of parsed.items ?? parsed) queue.enqueue(event)
      }
      const outcome = await queue.sendNext(process.env.MGLABS_RECEIVER_SECRET)
      process.stdout.write(String(outcome) + '\n')
      if (outcome === 'retry' || outcome === 'disabled') process.exitCode = 1
    }
  } finally {
    queue.close()
  }
}
