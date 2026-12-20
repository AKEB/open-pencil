import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { documentParams } from '#cloud/server/validation'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

const uuidSchema = v.pipe(v.string(), v.uuid())
const revisionSchema = v.nullable(uuidSchema)
const commandSchema = v.union([
  v.strictObject({
    action: v.literal('start'),
    revision: revisionSchema,
    seconds: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(7200))
  }),
  v.strictObject({
    action: v.picklist(['stop', 'pause', 'resume', 'extend']),
    revision: uuidSchema
  })
])
function remaining(timer: CloudDatabase['workshopTimer'] | undefined, now: number) {
  if (!timer) return 0
  return timer.deadline ? Math.max(0, timer.deadline.getTime() - now) : timer.pausedMs
}
function change(
  timer: CloudDatabase['workshopTimer'] | undefined,
  command: v.InferOutput<typeof commandSchema>,
  now: number
) {
  if ((timer?.revision ?? null) !== command.revision) return undefined
  const ms = remaining(timer, now)
  const revision = crypto.randomUUID()
  const running = (time: number) => ({ revision, deadline: new Date(now + time), pausedMs: 0 })
  const pause = (pausedMs: number) => ({ revision, deadline: null, pausedMs })
  if (command.action === 'start') return ms ? undefined : running(command.seconds * 1000)
  if (!ms) return undefined
  if (command.action === 'pause') return timer?.deadline ? pause(ms) : undefined
  if (command.action === 'resume') return timer?.deadline ? undefined : running(ms)
  if (command.action === 'stop') return pause(0)
  const next = Math.min(7200000, ms + 60000)
  return timer?.deadline ? running(next) : pause(next)
}
export function sessionTimer(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.on(['GET', 'POST'], '/:documentId/timer', documentParams, async (c) => {
    const documentId = c.req.valid('param').documentId
    if (!v.is(uuidSchema, documentId)) return c.notFound()
    c.header('Cache-Control', 'private, no-store')
    const input =
      c.req.method === 'POST'
        ? v.safeParse(commandSchema, await c.req.json().catch(() => null))
        : null
    if (input && !input.success) return c.json({ error: 'Invalid command' }, 400)
    return db.transaction().execute(async (tx) => {
      const access = await resolveDocumentAccess(tx, c.get('actor').userId, documentId)
      if (!access) return c.notFound()
      const manage = access.permission === 'edit' && access.canManageSharing
      if (input) {
        if (!manage) return c.notFound()
        await tx
          .selectFrom('document')
          .where('id', '=', documentId)
          .select('id')
          .forUpdate()
          .executeTakeFirstOrThrow()
      }
      let timer = await tx
        .selectFrom('workshopTimer')
        .where('documentId', '=', documentId)
        .selectAll()
        .executeTakeFirst()
      const now = Date.now()
      if (input) {
        const patch = change(timer, input.output, now)
        if (!patch) return c.json({ error: 'Timer changed' }, 409)
        timer = { documentId, ...patch }
        await tx
          .insertInto('workshopTimer')
          .values(timer)
          .onConflict((oc) => oc.column('documentId').doUpdateSet(patch))
          .execute()
      }
      const ms = remaining(timer, now)
      return c.json({
        manage,
        revision: timer?.revision ?? null,
        remaining: Math.ceil(ms / 1000),
        running: Boolean(timer?.deadline && ms)
      })
    })
  })
  return app
}
