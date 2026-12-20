import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { documentParams } from '#cloud/server/validation'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

const uuidSchema = v.pipe(v.string(), v.uuid())
const musicSchema = v.union([
  v.strictObject({
    action: v.literal('start'),
    revision: v.nullable(uuidSchema),
    track: v.picklist(['grove', 'rain'])
  }),
  v.strictObject({ action: v.picklist(['pause', 'resume', 'stop']), revision: uuidSchema })
])
type Music = CloudDatabase['workshopMusic']
function snapshot(row: Music | undefined, now: number) {
  const revision = row?.revision ?? null
  if (!row?.track || row.expires.getTime() <= now)
    return { track: null, positionMs: 0, running: false, revision }
  return {
    track: row.track,
    positionMs: row.positionMs + (row.startedAt ? Math.max(0, now - row.startedAt.getTime()) : 0),
    running: !!row.startedAt,
    revision
  }
}
function change(row: Music | undefined, command: v.InferOutput<typeof musicSchema>, now: number) {
  const current = snapshot(row, now)
  if (command.revision !== current.revision) return null
  const revision = crypto.randomUUID()
  if (command.action === 'start')
    return {
      revision,
      track: command.track,
      positionMs: 0,
      startedAt: new Date(now),
      expires: new Date(now + 7200000)
    }
  if (!row || !current.track) return null
  if (command.action === 'stop')
    return { revision, track: null, positionMs: 0, startedAt: null, expires: new Date(now) }
  if ((command.action === 'pause') !== current.running) return null
  return {
    revision,
    track: current.track,
    positionMs: current.positionMs,
    startedAt: current.running ? null : new Date(now),
    expires: row.expires
  }
}
export function workshopMusic(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.on(['GET', 'POST'], '/:documentId/music', documentParams, async (c) => {
    const documentId = c.req.valid('param').documentId
    c.header('Cache-Control', 'private, no-store')
    if (!v.is(uuidSchema, documentId)) return c.notFound()
    const input =
      c.req.method === 'POST'
        ? v.safeParse(musicSchema, await c.req.json().catch(() => null))
        : null
    if (input && !input.success) return c.json({ error: 'Invalid music command' }, 400)
    return db.transaction().execute(async (tx) => {
      const access = await resolveDocumentAccess(tx, c.get('actor').userId, documentId)
      if (!access) return c.notFound()
      const manage = access.permission === 'edit' && access.canManageSharing
      if (input) {
        if (!manage) return c.notFound()
        await tx
          .selectFrom('document')
          .select('id')
          .where('id', '=', documentId)
          .forUpdate()
          .executeTakeFirstOrThrow()
      }
      let row = await tx
        .selectFrom('workshopMusic')
        .selectAll()
        .where('documentId', '=', documentId)
        .executeTakeFirst()
      const now = Date.now()
      if (input) {
        const patch = change(row, input.output, now)
        if (!patch) return c.json({ error: 'Session changed' }, 409)
        row = { documentId, ...patch }
        await tx
          .insertInto('workshopMusic')
          .values(row)
          .onConflict((oc) => oc.column('documentId').doUpdateSet(patch))
          .execute()
      }
      return c.json({ manage, ...snapshot(row, now) })
    })
  })
  return app
}
