import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { documentParams } from '#cloud/server/validation'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

const guardSchema = v.strictObject({
  mode: v.picklist(['inherit', 'password', 'disabled']),
  revision: v.nullable(v.pipe(v.string(), v.uuid()))
})
/** Owners may further restrict links, never override a deployment's restrictions. */
export function ownerLinks(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.on(['GET', 'POST'], '/:documentId/owner-links', documentParams, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const userId = c.get('actor').userId
    const { documentId } = c.req.valid('param')
    const post = c.req.method === 'POST'
    if (post && !c.req.header('content-type')?.startsWith('application/json'))
      return c.body(null, 415)
    const input = post ? v.safeParse(guardSchema, await c.req.json().catch(() => null)) : null
    if (input && !input.success) return c.body(null, 400)
    return db.transaction().execute(async (tx) => {
      const found = await tx
        .selectFrom('document')
        .innerJoin('workspace', 'workspace.id', 'document.workspaceId')
        .where('document.id', '=', documentId)
        .where('document.deletedAt', 'is', null)
        .where('workspace.ownerId', '=', userId)
        .select('workspace.id')
        .forShare()
        .executeTakeFirst()
      if (!found) return c.notFound()
      if (!input)
        return c.json(
          (await tx
            .selectFrom('ownerLinks')
            .select(['mode', 'revision'])
            .where('userId', '=', userId)
            .executeTakeFirst()) ?? { mode: 'inherit', revision: null }
        )
      const { mode, revision } = input.output
      const data = { mode, revision: crypto.randomUUID() }
      const result = revision
        ? await tx
            .updateTable('ownerLinks')
            .set(data)
            .where('userId', '=', userId)
            .where('revision', '=', revision)
            .returning('revision')
            .executeTakeFirst()
        : await tx
            .insertInto('ownerLinks')
            .values({ ...data, userId })
            .onConflict((oc) => oc.doNothing())
            .returning('revision')
            .executeTakeFirst()
      if (!result) return c.body(null, 409)
      return c.json(data)
    })
  })
  return app
}
