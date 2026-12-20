import { widgetSchema } from '#cloud/contract'
import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { validatedParams } from '#cloud/server/validation'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

const audienceSchema = v.picklist(['all', 'editors', 'admins', 'none'])
const eventSchema = v.strictObject({
  action: v.picklist(['install', 'remove', 'run', 'error']),
  revision: v.pipe(v.string(), v.uuid())
})
const paramsSchema = v.object({
  documentId: v.pipe(v.string(), v.uuid()),
  operation: v.picklist(['events', 'policy'])
})
// Lock the workspace before the template and its consent. Publication and
// audience changes use the same order, so consent cannot outlive its revision.
async function recordConsent(
  tx: Kysely<CloudDatabase>,
  workspaceId: string,
  userId: string,
  input: v.InferOutput<typeof eventSchema>
) {
  const { revision, action } = input
  const row = await tx
    .selectFrom('teamTemplate')
    .select('content')
    .where('workspaceId', '=', workspaceId)
    .where('kind', '=', 'inspector')
    .where('revision', '=', revision)
    .forShare()
    .executeTakeFirst()
  if (!row || !v.is(widgetSchema, row.content)) return 409
  if (action === 'install') {
    const result = await tx
      .insertInto('inspectorInstall')
      .values({ workspaceId, revision, userId })
      .onConflict((oc) => oc.doNothing())
      .executeTakeFirst()
    if (!result.numInsertedOrUpdatedRows) return 204
  } else {
    const grant = await tx
      .selectFrom('inspectorInstall')
      .select('revision')
      .where('workspaceId', '=', workspaceId)
      .where('revision', '=', revision)
      .where('userId', '=', userId)
      .forUpdate()
      .executeTakeFirst()
    if (!grant) return 403
    if (action === 'remove')
      await tx
        .deleteFrom('inspectorInstall')
        .where('workspaceId', '=', workspaceId)
        .where('revision', '=', revision)
        .where('userId', '=', userId)
        .execute()
  }
  return null
}
export function inspectorAllowed(role: string, audience: string) {
  return (
    audience === 'all' ||
    (audience === 'editors' && (role === 'editor' || role === 'admin')) ||
    (audience === 'admins' && role === 'admin')
  )
}
export function usageRoutes(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.on(
    ['GET', 'POST'],
    '/:documentId/templates/inspector/:operation',
    validatedParams(paramsSchema),
    async (c) => {
      c.header('Cache-Control', 'private, no-store')
      const user = c.get('actor').userId
      const { documentId, operation } = c.req.valid('param')
      const post = c.req.method === 'POST'
      if (post && !c.req.header('content-type')?.startsWith('application/json'))
        return c.body(null, 415)
      const raw: unknown = post ? await c.req.json().catch(() => null) : null
      return db.transaction().execute(async (tx) => {
        const rights = await resolveDocumentAccess(tx, user, documentId)
        if (!rights) return c.notFound()
        const member = await tx
          .selectFrom('document')
          .innerJoin('workspaceMember', 'workspaceMember.workspaceId', 'document.workspaceId')
          .where('document.id', '=', documentId)
          .where('workspaceMember.userId', '=', user)
          .select(['workspaceMember.workspaceId', 'workspaceMember.role'])
          .forShare()
          .executeTakeFirst()
        if (!member) return c.notFound()
        const { role, workspaceId } = member
        const admin = role === 'admin' && rights.permission === 'edit'
        if (operation === 'policy' && post) {
          if (!admin) return c.body(null, 403)
          const parsed = v.safeParse(v.strictObject({ audience: audienceSchema }), raw)
          if (!parsed.success) return c.body(null, 400)
          const before = await tx
            .selectFrom('workspace')
            .select('inspectorAudience')
            .where('id', '=', workspaceId)
            .forUpdate()
            .executeTakeFirstOrThrow()
          if (before.inspectorAudience === parsed.output.audience) return c.body(null, 204)
          await tx.deleteFrom('inspectorInstall').where('workspaceId', '=', workspaceId).execute()
          // Re-enabling an audience between client polls must not restore a prior consent.
          const connectors = await tx
            .selectFrom('teamTemplate')
            .select('name')
            .where('workspaceId', '=', workspaceId)
            .where('kind', '=', 'connector')
            .orderBy('name')
            .execute()
          for (const connector of connectors)
            await tx
              .updateTable('teamTemplate')
              .set({ revision: crypto.randomUUID() })
              .where('workspaceId', '=', workspaceId)
              .where('kind', '=', 'connector')
              .where('name', '=', connector.name)
              .execute()
          await tx
            .updateTable('workspace')
            .set({ inspectorAudience: parsed.output.audience })
            .where('id', '=', workspaceId)
            .execute()
          return c.body(null, 204)
        }
        const { inspectorAudience } = await tx
          .selectFrom('workspace')
          .select('inspectorAudience')
          .where('id', '=', workspaceId)
          .forShare()
          .executeTakeFirstOrThrow()
        const allowed = inspectorAllowed(role, inspectorAudience)
        if (operation === 'policy') {
          const grants = allowed
            ? await tx
                .selectFrom('inspectorInstall')
                .select('revision')
                .where('workspaceId', '=', workspaceId)
                .where('userId', '=', user)
                .execute()
            : []
          return c.json({
            allowed,
            manage: admin,
            audience: inspectorAudience,
            installed: grants.map((g) => g.revision)
          })
        }
        if (!post) {
          if (!admin) return c.body(null, 403)
          const rows = await tx
            .selectFrom('inspectorUsage')
            .select(['revision', 'action', 'total'])
            .where('workspaceId', '=', workspaceId)
            .orderBy('revision')
            .execute()
          const items = new Map<
            string,
            { revision: string; install: number; run: number; error: number; remove: number }
          >()
          for (const row of rows) {
            const item = items.get(row.revision) ?? {
              revision: row.revision,
              install: 0,
              run: 0,
              error: 0,
              remove: 0
            }
            item[row.action] = row.total
            items.set(row.revision, item)
          }
          return c.json({ items: [...items.values()] })
        }
        if (!allowed) return c.body(null, 403)
        const parsed = v.safeParse(eventSchema, raw)
        if (!parsed.success) return c.body(null, 400)
        const { revision, action } = parsed.output
        const status = await recordConsent(tx, workspaceId, user, parsed.output)
        if (status) return c.body(null, status)
        await tx
          .insertInto('inspectorUsage')
          .values({ workspaceId, revision, action, total: 1 })
          .onConflict((oc) =>
            oc
              .columns(['workspaceId', 'revision', 'action'])
              .doUpdateSet((eb) => ({ total: eb('inspectorUsage.total', '+', 1) }))
          )
          .execute()
        return c.body(null, 204)
      })
    }
  )
  return app
}
