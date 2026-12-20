import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { documentParams } from '#cloud/server/validation'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

const uuidSchema = v.pipe(v.string(), v.uuid())
const briefSchema = v.strictObject({
  base: v.nullable(uuidSchema),
  design: uuidSchema,
  text: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1),
    v.maxLength(4000),
    v.check((t) => !t.includes('\0') && t.split('\n').length <= 100)
  )
})

export function requirements(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.on(['GET', 'POST'], '/:documentId/requirements', documentParams, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const { documentId } = c.req.valid('param')
    const author = c.get('actor').userId
    const layer = c.req.query('layer')
    if (!v.is(uuidSchema, documentId) || !layer || layer.length > 256 || layer.includes('\0'))
      return c.body(null, 400)
    const post = c.req.method === 'POST'
    if (post && !c.req.header('content-type')?.startsWith('application/json'))
      return c.body(null, 415)
    const parsed = post ? v.safeParse(briefSchema, await c.req.json().catch(() => null)) : undefined
    if (parsed && !parsed.success) return c.body(null, 400)
    const input = parsed?.output
    return db.transaction().execute(async (tx) => {
      const query = tx
        .selectFrom('document')
        .select('currentRevisionId')
        .where('id', '=', documentId)
        .where('disabledAt', 'is', null)
        .where('deletedAt', 'is', null)
      const doc = await (input ? query.forUpdate() : query).executeTakeFirst()
      if (!doc) return c.notFound()
      const access = await resolveDocumentAccess(tx, author, documentId)
      if (!access) return c.notFound()
      if (input && access.permission !== 'edit') return c.body(null, 403)
      const design = doc.currentRevisionId
      const recent = () =>
        tx
          .selectFrom('documentBrief')
          .where('documentId', '=', documentId)
          .where('layer', '=', layer)
      const history = () =>
        recent()
          .select(['id', 'design', 'text', 'createdAt'])
          .orderBy('sequence', 'desc')
          .limit(20)
          .execute()
      if (input) {
        const latest = await recent().select('id').orderBy('sequence', 'desc').executeTakeFirst()
        if (input.base !== (latest?.id ?? null) || input.design !== design)
          return c.json({ design, history: await history() }, 409)
        if (input.base) {
          const old = await recent()
            .select('sequence')
            .orderBy('sequence', 'desc')
            .offset(18)
            .executeTakeFirst()
          if (old)
            await tx
              .deleteFrom('documentBrief')
              .where('documentId', '=', documentId)
              .where('layer', '=', layer)
              .where('sequence', '<', old.sequence)
              .execute()
        } else {
          const { count } = await tx
            .selectFrom('documentBrief')
            .where('documentId', '=', documentId)
            .select((eb) => eb.fn.count('id').as('count'))
            .executeTakeFirstOrThrow()
          if (Number(count) >= 10000) return c.body(null, 413)
        }
        await tx
          .insertInto('documentBrief')
          .values({
            id: crypto.randomUUID(),
            author,
            documentId,
            layer,
            text: input.text,
            design: input.design
          })
          .execute()
      }
      return c.json({ design, history: await history() })
    })
  })
  return app
}
