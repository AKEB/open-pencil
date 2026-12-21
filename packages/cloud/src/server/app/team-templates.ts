import { widgetSchema } from '#cloud/contract'
import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { validatedParams } from '#cloud/server/validation'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

import { validCampaign } from './campaign-proof'
import { inspectorAllowed, usageRoutes } from './inspector-usage'
const connectorSchema = v.pipe(
  v.string(),
  v.maxLength(500),
  v.parseJson(),
  v.strictObject({
    name: v.pipe(
      v.string(),
      v.regex(/^[A-Za-z][A-Za-z0-9_-]{1,39}$/),
      v.check((s) => !['open-pencil', 'constructor', 'prototype'].includes(s.toLowerCase()))
    ),
    url: v.pipe(v.string(), v.maxLength(256), v.regex(/^https:\/\/[a-z0-9.-]+\/mcp$/u), v.url()),
    access: v.pipe(
      v.string(),
      v.trim(),
      v.minLength(1),
      v.maxLength(160),
      v.regex(/^[^\p{Cc}\p{Cf}]+$/u)
    )
  })
)
const paramsSchema = v.object({
  documentId: v.pipe(v.string(), v.uuid()),
  kind: v.picklist([
    'connector',
    'board',
    'formPrompt',
    'copy',
    'name',
    'paint',
    'widget',
    'workshop',
    'slides',
    'motion',
    'inspector',
    'campaignLayout',
    'campaignCopy',
    'motionRules',
    'brandLayout'
  ])
})
const changeSchema = v.strictObject({
  name: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1),
    v.maxLength(60),
    v.check((s) => !/[\p{Cc}]/u.test(s)),
    v.transform((s) => s.normalize('NFC'))
  ),
  revision: v.nullable(v.pipe(v.string(), v.uuid())),
  content: v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64000)))
})

// Defense in depth for pasted examples. Human review still covers free-form confidential text.
function sensitiveInstruction(text: string) {
  const normalized = text.normalize('NFKC')
  return /@[^\s@]+\.[a-z]{2,}|\bBearer\s+\S+|(?:api[ _-]?key|password|secret|token|пароль|токен|answers?)["']?\s*[:=]\s*\S|\bsk-[a-z0-9_-]{12,}|\+?\d(?:[ ()-]*\d){9,}/iu.test(
    normalized
  )
}

/** Inert, explicitly published copies only. No document payload, provider configuration or answers. */
export function teamTemplates(db: Kysely<CloudDatabase>) {
  const app = new Hono<CloudAPIEnvironment>()
  app.route('/', usageRoutes(db))
  app.on(
    ['GET', 'POST'],
    '/:documentId/templates/:kind',
    validatedParams(paramsSchema),
    async (c) => {
      c.header('Cache-Control', 'private, no-store')
      const { documentId, kind } = c.req.valid('param')
      const user = c.get('actor').userId
      const post = c.req.method === 'POST'
      if (post && !c.req.header('content-type')?.startsWith('application/json'))
        return c.json({ error: 'Expected JSON' }, 400)
      const parsed = post ? v.safeParse(changeSchema, await c.req.json().catch(() => null)) : null
      if (parsed && !parsed.success) return c.json({ error: 'Invalid template' }, 400)
      const input = parsed?.output
      const validationError = invalidTemplate(kind, input)
      if (validationError) return c.json({ error: validationError }, 400)
      return db.transaction().execute(async (tx) => {
        const access = await resolveDocumentAccess(tx, user, documentId)
        if (!access) return c.notFound()
        const member = await tx
          .selectFrom('document')
          .innerJoin('workspaceMember', 'workspaceMember.workspaceId', 'document.workspaceId')
          .where('document.id', '=', documentId)
          .where('workspaceMember.userId', '=', user)
          .select(['workspaceMember.workspaceId', 'workspaceMember.role'])
          .forShare()
          .executeTakeFirst()
        if (!member) return c.notFound()
        const { workspaceId } = member
        if (input) {
          if (member.role !== 'admin' || access.permission !== 'edit')
            return c.json({ error: 'Administrator required' }, 403)
          await tx
            .selectFrom('workspace')
            .select('id')
            .where('id', '=', workspaceId)
            .forUpdate()
            .executeTakeFirstOrThrow()
        }
        if (kind === 'inspector' || kind === 'connector' || kind === 'widget') {
          const { inspectorAudience } = await tx
            .selectFrom('workspace')
            .select('inspectorAudience')
            .where('id', '=', workspaceId)
            .executeTakeFirstOrThrow()
          if (!inspectorAllowed(member.role, inspectorAudience)) return c.body(null, 403)
        }
        const manage = member.role === 'admin' && access.permission === 'edit'
        const all = () =>
          tx
            .selectFrom('teamTemplate')
            .where('workspaceId', '=', workspaceId)
            .where('kind', '=', kind)
        if (input) {
          const { name, content, revision } = input
          const present = await all().select(['revision', 'name']).execute()
          const previous = present.find((item) => item.name.toLowerCase() === name.toLowerCase())
          if ((previous?.revision ?? null) !== revision || (!previous && !content))
            return c.json({ error: 'Template changed' }, 409)
          if (previous) {
            await tx
              .deleteFrom('teamTemplate')
              .where('workspaceId', '=', workspaceId)
              .where('kind', '=', kind)
              .where('name', '=', previous.name)
              .execute()
          } else if (present.length >= 50) return c.json({ error: 'Catalogue full' }, 409)
          if (content)
            await tx
              .insertInto('teamTemplate')
              .values({ workspaceId, kind, name, revision: crypto.randomUUID(), content })
              .execute()
        }
        const items = await all().select(['name', 'revision', 'content']).orderBy('name').execute()
        return c.json({ manage, items })
      })
    }
  )
  return app
}
function invalidTemplate(kind: string, input: v.InferOutput<typeof changeSchema> | undefined) {
  if (!input?.content) return null
  if (kind === 'campaignLayout') return validCampaign(input.content) ? null : 'Invalid campaign'
  if (kind === 'connector' && !v.is(connectorSchema, input.content)) return 'Invalid connector'
  if (kind === 'inspector' && !v.is(widgetSchema, input.content))
    return 'Expected a selection-only manifest'
  if (
    (kind === 'formPrompt' || kind === 'connector') &&
    [input.name, input.content].some(sensitiveInstruction)
  )
    return 'Remove sensitive data before publishing'
  if (
    input.content.length > 500 &&
    !['board', 'inspector', 'motionRules', 'campaignCopy', 'brandLayout'].includes(kind)
  )
    return 'Instruction too long'
  return null
}
