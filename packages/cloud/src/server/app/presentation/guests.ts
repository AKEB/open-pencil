import type { CloudAPIEnvironment } from '#cloud/server/api'
import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { CLOUD_FEATURE_KEYS } from '#cloud/server/policy/keys'
import type { CloudPolicy } from '#cloud/server/policy/policy'
import { workspacePolicyContext } from '#cloud/server/policy/workspace'
import {
  requiresPassword,
  replaceLock,
  passwordVerifier,
  protectedLink
} from '#cloud/server/sharing/password'
import { anyBanned } from '#cloud/server/sharing/suspended'
import { documentParams, validatedParams } from '#cloud/server/validation'
import type { Hono, Context } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

import { checkPass, playLock, unlockPlay } from './password'
const idSchema = v.pipe(v.string(), v.uuid())

const guestSchema = v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]{1,128}$/))
const rosterSchema = v.pipe(
  v.array(guestSchema),
  v.maxLength(20),
  v.check((ids) => new Set(ids).size === ids.length)
)
// The legacy field is text. Commas cannot occur in validated user IDs, so older
// servers still understand a singleton and fail closed for a group.
export function invited(value: string | null, userId: string) {
  return value?.split(',').includes(userId) ?? false
}

function narrows(ids: (string | null)[], previous?: string[]) {
  return Boolean(
    ids.length &&
    previous &&
    previous.length > ids.length &&
    ids.every((id) => id && previous.includes(id))
  )
}

export function installGuestRoutes(
  app: Hono<CloudAPIEnvironment>,
  db: Kysely<CloudDatabase>,
  policy: CloudPolicy,
  deploymentMode: 'official' | 'self-hosted'
) {
  async function mayInvite(documentId: string) {
    const ctx = await workspacePolicyContext(db, { documentId }, { deploymentMode })
    return (
      !!ctx &&
      (await policy.boolean(CLOUD_FEATURE_KEYS.links, false, ctx)) &&
      (await policy.boolean(CLOUD_FEATURE_KEYS.guestView, false, ctx))
    )
  }
  app.post('/manage/:documentId/guest', documentParams, async (c) => {
    const documentId = c.req.valid('param').documentId
    if (!v.is(idSchema, documentId)) return c.notFound()
    const author = c.get('actor').userId
    const rights = await resolveDocumentAccess(db, author, documentId)
    if (!rights?.canManageSharing || rights.permission !== 'edit') return c.notFound()
    const parsed = v.safeParse(
      v.strictObject({
        token: idSchema,
        password: v.optional(
          v.pipe(
            v.string(),
            v.maxLength(128),
            v.check((s) => s.trim().length >= 12)
          )
        ),
        guestId: v.nullable(v.union([guestSchema, rosterSchema])),
        previousGuestIds: v.optional(rosterSchema)
      }),
      await c.req.json().catch(() => undefined)
    )
    if (!parsed.success) return c.json({ error: 'Invalid recipient' }, 400)
    const { token, guestId: input, previousGuestIds } = parsed.output
    if (Array.isArray(input) && !previousGuestIds)
      return c.json({ error: 'Previous recipients required' }, 400)
    const ids = Array.isArray(input) ? input : [input]
    const guestId = ids.join(',') || null
    const removingOnly = narrows(ids, previousGuestIds)
    if (guestId && !(await mayInvite(documentId))) return c.notFound()
    const password = parsed.output.password
    if (
      guestId &&
      !password &&
      !removingOnly &&
      (await requiresPassword(db, policy, documentId, deploymentMode))
    )
      return c.json({ error: 'Password required' }, 403)
    const verifier = guestId && password ? await passwordVerifier(password) : undefined
    const result = await db.transaction().execute(async (tx) => {
      let update = tx
        .updateTable('documentPresentation')
        .set({ guestId, guestToken: guestId ? token : null })
        .where('token', '=', token)
        .where('documentId', '=', documentId)
        .where('author', '=', author)
        .where('expires', '>', new Date())
      if (previousGuestIds) {
        if (previousGuestIds.length)
          update = update
            .where('guestToken', '=', token)
            .where('guestId', '=', previousGuestIds.join(','))
        else
          update = update.where((eb) =>
            eb.or([
              eb('guestId', 'is', null),
              eb('guestToken', 'is', null),
              eb('guestToken', '!=', token)
            ])
          )
      }
      const changed = await update.executeTakeFirst()
      if (!changed.numUpdatedRows) return false
      if (removingOnly && !verifier) return true
      if (!guestId || verifier) await replaceLock(tx, playLock(token), documentId, verifier)
      else if (await protectedLink(tx, playLock(token)))
        await tx.deleteFrom('linkPass').where('lockId', '=', playLock(token)).execute()
      return true
    })
    if (!result) return c.notFound()
    return c.json({ ok: true })
  })
  async function mayPlay(
    row: Pick<
      CloudDatabase['documentPresentation'],
      'author' | 'guestToken' | 'guestId' | 'documentId'
    >,
    token: string,
    userId: string
  ) {
    if (await anyBanned(db, [row.author])) return false
    const rights = await resolveDocumentAccess(db, row.author, row.documentId)
    if (!rights?.canManageSharing || rights.permission !== 'edit') return false
    const member = await db
      .selectFrom('document')
      .innerJoin('workspaceMember', 'workspaceMember.workspaceId', 'document.workspaceId')
      .where('document.id', '=', row.documentId)
      .where('workspaceMember.userId', '=', userId)
      .select('workspaceMember.userId')
      .executeTakeFirst()
    if (
      !member &&
      (row.guestToken !== token ||
        !invited(row.guestId, userId) ||
        !(await mayInvite(row.documentId)))
    )
      return false
    return true
  }
  app.post('/:token/unlock', validatedParams(v.object({ token: idSchema })), async (c) => {
    const token = c.req.valid('param').token
    const row = await db
      .selectFrom('documentPresentation')
      .select(['author', 'documentId', 'guestId', 'guestToken'])
      .where('token', '=', token)
      .where('expires', '>', new Date())
      .executeTakeFirst()
    if (
      !row ||
      !invited(row.guestId, c.get('actor').userId) ||
      !(await mayPlay(row, token, c.get('actor').userId))
    )
      return c.notFound()
    return unlockPlay(db, c, token)
  })

  return async (
    c: Context<CloudAPIEnvironment>,
    row: Parameters<typeof mayPlay>[0],
    token: string,
    screen: boolean
  ) => {
    const user = c.get('actor').userId
    if (!(await mayPlay(row, token, user))) return c.notFound()
    if (!invited(row.guestId, user)) return null
    return checkPass(
      db,
      c,
      token,
      await requiresPassword(db, policy, row.documentId, deploymentMode),
      screen
    )
  }
}
