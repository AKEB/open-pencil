import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { advanceCollaborationEpoch } from '#cloud/server/sharing/access'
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
  const guestSchema = v.strictObject({
    email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.email(), v.maxLength(254))
  })
  app.post('/:documentId/owner-links/revoke-guest', documentParams, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.body(null, 415)
    const input = v.safeParse(guestSchema, await c.req.json().catch(() => null))
    if (!input.success) return c.body(null, 400)
    const { documentId } = c.req.valid('param')
    const owner = c.get('actor').userId
    const { email } = input.output
    return db.transaction().execute(async (tx) => {
      const spaces = tx.selectFrom('workspace').select('id').where('ownerId', '=', owner).forShare()
      const docs = tx.selectFrom('document').select('id').where('workspaceId', 'in', spaces)
      if (
        !(await docs.where('id', '=', documentId).where('deletedAt', 'is', null).executeTakeFirst())
      )
        return c.notFound()
      const guest = tx
        .selectFrom('user')
        .select((eb) => eb.cast<string>('id', 'text').as('id'))
        .where((eb) => eb(eb.fn<string>('lower', ['email']), '=', email))
      const now = new Date()
      const invitations = await tx
        .updateTable('documentInvitation')
        .set({ revokedAt: now })
        .where('emailNormalized', '=', email)
        .where('documentId', 'in', docs)
        .where('acceptedAt', 'is', null)
        .where('revokedAt', 'is', null)
        .executeTakeFirst()
      const changed = await tx
        .updateTable('documentGrant')
        .set({ revokedAt: now, updatedAt: now, briefEditor: false })
        .where('userId', 'in', guest)
        .where('userId', '!=', owner)
        .where('documentId', 'in', docs)
        .where('revokedAt', 'is', null)
        .returning('documentId')
        .execute()
      for (const id of changed.map((row) => row.documentId).sort())
        await advanceCollaborationEpoch(tx, id)
      return c.json({ grants: changed.length, invitations: Number(invitations.numUpdatedRows) })
    })
  })
  return app
}
