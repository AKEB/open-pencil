import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import type { CloudPolicy } from '#cloud/server/policy/policy'
import { documentParams } from '#cloud/server/validation'
import { type Context, Hono } from 'hono'
import type { Kysely, Transaction } from 'kysely'
import * as v from 'valibot'

import { transfer } from './studio-transfer'

const idSchema = v.pipe(v.string(), v.uuid())
const nameSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1),
  v.maxLength(100),
  v.regex(/^[^\p{Cc}/]+$/u)
)
const changeSchema = v.strictObject({
  revision: v.nullable(idSchema),
  action: v.variant('type', [
    v.strictObject({
      type: v.literal('policy'),
      mode: v.picklist(['inherit', 'password', 'disabled'])
    }),
    v.strictObject({ type: v.literal('join'), parentId: v.nullable(idSchema) }),
    v.strictObject({ type: v.literal('folder'), name: nameSchema, parentId: v.nullable(idSchema) }),
    v.strictObject({ type: v.literal('file'), folderId: v.nullable(idSchema) }),
    v.strictObject({ type: v.literal('rename'), id: idSchema, name: nameSchema }),
    v.strictObject({
      type: v.literal('transfer'),
      id: idSchema,
      target: idSchema,
      ownerId: v.pipe(v.string(), v.minLength(1), v.maxLength(255))
    }),
    v.strictObject({ type: v.literal('remove'), id: idSchema })
  ])
})

async function administered(tx: Transaction<CloudDatabase>, userId: string) {
  return tx
    .selectFrom('workspace')
    .innerJoin('workspaceMember', 'workspaceMember.workspaceId', 'workspace.id')
    .leftJoin('studioTeam', 'studioTeam.workspaceId', 'workspace.id')
    .where('workspaceMember.role', '=', 'admin')
    .where('workspaceMember.userId', '=', userId)
    .select([
      'workspace.id',
      'workspace.name',
      'workspace.ownerId',
      'studioTeam.parentId',
      'studioTeam.mode',
      'studioTeam.revision'
    ])
    .orderBy('workspace.name')
    .execute()
}

type Action = v.InferOutput<typeof changeSchema>['action']
type Teams = Awaited<ReturnType<typeof administered>>
type Tx = Transaction<CloudDatabase>
type Ctx = Context<CloudAPIEnvironment>
async function policy(
  c: Ctx,
  tx: Tx,
  user: string,
  team: Teams[number],
  teams: Teams,
  action: Extract<Action, { type: 'policy' | 'join' }>
) {
  const workspaceId = team.id
  const next = { mode: team.mode ?? 'inherit', parentId: team.parentId }
  if (action.type === 'policy') {
    if (team.ownerId !== user) return c.body(null, 403)
    next.mode = action.mode
  } else {
    // The team owner must also administer the organisation. A member cannot unilaterally escape its rules.
    if (team.ownerId !== user) return c.body(null, 403)
    if (team.parentId) {
      const parent = teams.find((t) => t.id === team.parentId)
      if (!parent || (parent.mode && parent.mode !== 'inherit')) return c.body(null, 403)
    }
    if (action.parentId) {
      if (
        action.parentId === workspaceId ||
        !teams.some((t) => t.id === action.parentId && !t.parentId)
      )
        return c.notFound()
      const child = await tx
        .selectFrom('studioTeam')
        .where('parentId', '=', workspaceId)
        .select('workspaceId')
        .executeTakeFirst()
      if (child) return c.body(null, 409)
    }
    next.parentId = action.parentId
  }
  return next
}
async function arrange(
  c: Ctx,
  tx: Tx,
  workspaceId: string,
  documentId: string,
  folders: { id: string; parentId: string | null; name: string }[],
  action: Exclude<Action, { type: 'policy' | 'join' | 'transfer' }>
) {
  const has = (key: string) => folders.some((f) => f.id === key)
  if (action.type === 'folder') {
    if (action.parentId && !has(action.parentId)) return c.notFound()
    if (
      folders.length >= 500 ||
      folders.some((f) => f.parentId === action.parentId && f.name === action.name)
    )
      return c.body(null, 409)
    await tx
      .insertInto('studioFolder')
      .values({
        id: crypto.randomUUID(),
        workspaceId,
        parentId: action.parentId,
        name: action.name
      })
      .execute()
  } else if (action.type === 'file') {
    if (action.folderId && !has(action.folderId)) return c.notFound()
    const current = await tx
      .selectFrom('document')
      .where('id', '=', documentId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .select('id')
      .forShare()
      .executeTakeFirst()
    if (!current) return c.body(null, 409)
    await tx.deleteFrom('studioItem').where('documentId', '=', documentId).execute()
    if (action.folderId)
      await tx.insertInto('studioItem').values({ documentId, folderId: action.folderId }).execute()
  } else {
    if (!has(action.id)) return c.notFound()
    if (action.type === 'rename') {
      const entry = folders.find((f) => f.id === action.id)
      if (
        folders.some(
          (f) => f.id !== action.id && f.parentId === entry?.parentId && f.name === action.name
        )
      )
        return c.body(null, 409)
      const parent = folders.find((f) => f.id === action.id)?.parentId
      if (
        folders.some((f) => f.id !== action.id && f.parentId === parent && f.name === action.name)
      )
        return c.body(null, 409)
      await tx
        .updateTable('studioFolder')
        .set({ name: action.name })
        .where('id', '=', action.id)
        .execute()
    } else {
      if (
        folders.some((f) => f.parentId === action.id) ||
        (await tx
          .selectFrom('studioItem')
          .where('folderId', '=', action.id)
          .select('documentId')
          .executeTakeFirst())
      )
        return c.body(null, 409)
      await tx.deleteFrom('studioFolder').where('id', '=', action.id).execute()
    }
  }

  return null
}
export function studioTeams(
  db: Kysely<CloudDatabase>,
  rules: {
    policy: CloudPolicy
    deploymentMode: 'official' | 'self-hosted'
    disconnect?: (id: string) => void
  }
) {
  const app = new Hono<CloudAPIEnvironment>()
  app.on(['GET', 'POST'], '/:documentId/studio', documentParams, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const user = c.get('actor').userId
    const { documentId } = c.req.valid('param')
    const post = c.req.method === 'POST'
    if (post && !c.req.header('content-type')?.startsWith('application/json'))
      return c.body(null, 415)
    const input = post ? v.safeParse(changeSchema, await c.req.json().catch(() => null)) : null
    if (input && !input.success) return c.body(null, 400)
    let moved: string[] = []
    const response = await db.transaction().execute(async (tx) => {
      const doc = await tx
        .selectFrom('document')
        .select('workspaceId')
        .where('id', '=', documentId)
        .where('deletedAt', 'is', null)
        .executeTakeFirst()
      if (!doc) return c.notFound()
      const { workspaceId } = doc
      if (input && !(await lock(tx, workspaceId, user, input.output.action))) return c.notFound()
      const teams = await administered(tx, user)
      const team = teams.find((t) => t.id === workspaceId)
      if (!team) return c.notFound()
      const folders = await tx
        .selectFrom('studioFolder')
        .where('workspaceId', '=', workspaceId)
        .select(['id', 'name', 'parentId'])
        .orderBy('name')
        .execute()
      if (!input) {
        const item = await tx
          .selectFrom('studioItem')
          .where('documentId', '=', documentId)
          .select('folderId')
          .executeTakeFirst()
        const files = await tx
          .selectFrom('studioItem')
          .innerJoin('document', 'document.id', 'studioItem.documentId')
          .select(['document.id', 'document.name', 'studioItem.folderId'])
          .where('document.workspaceId', '=', workspaceId)
          .where('document.deletedAt', 'is', null)
          .orderBy('document.name')
          .execute()
        return c.json({
          files,
          workspaceId,
          owner: team.ownerId === user,
          mode: team.mode ?? 'inherit',
          revision: team.revision,
          parentId: team.parentId,
          teams: teams.map(({ id, name, parentId, ownerId }) => ({ id, name, parentId, ownerId })),
          folders,
          folderId: item?.folderId ?? null
        })
      }
      if (input.output.revision !== team.revision) return c.body(null, 409)
      const action = input.output.action
      const next = {
        workspaceId,
        revision: crypto.randomUUID(),
        parentId: team.parentId,
        mode: team.mode ?? 'inherit'
      }
      if (action.type === 'transfer') {
        const changed = await transfer(tx, user, team, teams, folders, action, rules)
        if (!changed) return c.body(null, 409)
        moved = changed
      } else if (action.type === 'join' || action.type === 'policy') {
        const result = await policy(c, tx, user, team, teams, action)
        if (result instanceof Response) return result
        Object.assign(next, result)
      } else {
        const rejected = await arrange(c, tx, workspaceId, documentId, folders, action)
        if (rejected) return rejected
      }
      await tx
        .insertInto('studioTeam')
        .values(next)
        .onConflict((o) =>
          o
            .column('workspaceId')
            .doUpdateSet({ mode: next.mode, parentId: next.parentId, revision: next.revision })
        )
        .execute()
      return c.json({ revision: next.revision })
    })
    for (const id of moved) rules.disconnect?.(id)
    return response
  })
  return app
}

async function lock(tx: Tx, workspaceId: string, user: string, a: Action) {
  const ids = [workspaceId]
  if (a.type === 'transfer') ids.push(a.target)
  if (a.type === 'join' && a.parentId) ids.push(a.parentId)
  await tx
    .selectFrom('workspace')
    .select('id')
    .where('id', 'in', ids)
    .orderBy('id')
    .forUpdate()
    .execute()
  const member = await tx
    .selectFrom('workspaceMember')
    .select('role')
    .where('userId', '=', user)
    .where('workspaceId', 'in', ids)
    .forShare()
    .execute()
  return member.every((m) => m.role === 'admin') && member.length === ids.length
}
