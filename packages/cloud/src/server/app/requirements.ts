import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess, resolveDocumentCommentAccess } from '#cloud/server/documents/access'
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

const rightsSchema = v.strictObject({
  grant: uuidSchema,
  expected: v.boolean(),
  enabled: v.boolean()
})
function briefDelegation(app: Hono<CloudAPIEnvironment>, db: Kysely<CloudDatabase>) {
  app.on(['GET', 'POST'], '/:documentId/requirements/editors', documentParams, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const { documentId } = c.req.valid('param')
    if (!v.is(uuidSchema, documentId)) return c.body(null, 400)
    const admin = c.get('actor').userId
    const post = c.req.method === 'POST'
    if (post && !c.req.header('content-type')?.startsWith('application/json'))
      return c.body(null, 415)
    const change = post
      ? v.safeParse(rightsSchema, await c.req.json().catch(() => null))
      : undefined
    if (change && !change.success) return c.body(null, 400)
    return db.transaction().execute(async (tx) => {
      const doc = await tx
        .selectFrom('document')
        .select('id')
        .where('id', '=', documentId)
        .where('deletedAt', 'is', null)
        .where('disabledAt', 'is', null)
        .forUpdate()
        .executeTakeFirst()
      if (!doc || !(await resolveDocumentAccess(tx, admin, documentId))?.canManageSharing)
        return c.notFound()
      const update = change?.output
      if (update) {
        const changed = await tx
          .updateTable('documentGrant')
          .set({ briefEditor: update.enabled, updatedAt: new Date() })
          .where('id', '=', update.grant)
          .where('documentId', '=', documentId)
          .where('revokedAt', 'is', null)
          .where('permission', '=', 'view')
          .where('briefEditor', '=', update.expected)
          .returning('id')
          .executeTakeFirst()
        if (!changed) return c.body(null, 409)
      }
      const grants = await tx
        .selectFrom('documentGrant')
        .select(['id', 'userId', 'briefEditor'])
        .where('documentId', '=', documentId)
        .where('permission', '=', 'view')
        .where('revokedAt', 'is', null)
        .orderBy('userId')
        .execute()
      return c.json({ grants })
    })
  })
}
export function requirements(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  briefDelegation(app, db)
  for (const path of ['/:documentId/requirements', '/:documentId/requirements/discussion'] as const)
    app.on(['GET', 'POST'], path, documentParams, async (c) => {
      c.header('Cache-Control', 'private, no-store')
      const { documentId } = c.req.valid('param')
      const author = c.get('actor').userId
      const key = c.req.query('layer')
      const discussion = path.endsWith('/discussion')
      if (!v.is(uuidSchema, documentId) || !key || key.length > 256 || key.includes('\0'))
        return c.body(null, 400)
      // Comment streams use keys longer than any valid layer, even for older clients.
      const layer = discussion ? 'discussion/'.padEnd(257, '/') + key : key
      const post = c.req.method === 'POST'
      if (post && !c.req.header('content-type')?.startsWith('application/json'))
        return c.body(null, 415)
      const parsed = post
        ? v.safeParse(briefSchema, await c.req.json().catch(() => null))
        : undefined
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
        if (
          input &&
          discussion &&
          !(await resolveDocumentCommentAccess(tx, author, documentId))?.canComment
        )
          return c.body(null, 403)
        const delegated = async () =>
          (
            await tx
              .selectFrom('documentGrant')
              .select('briefEditor')
              .where('userId', '=', author)
              .where('documentId', '=', documentId)
              .where('permission', '=', 'view')
              .where('revokedAt', 'is', null)
              .executeTakeFirst()
          )?.briefEditor === true
        const canWrite = access.permission === 'edit' || (await delegated())
        if (input && !discussion && !canWrite) return c.body(null, 403)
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
            return c.json(
              { design, canWrite, canManage: access.canManageSharing, history: await history() },
              409
            )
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
        return c.json({
          design,
          canWrite,
          canManage: access.canManageSharing,
          history: await history()
        })
      })
    })
  return app
}
