import { createHash } from 'node:crypto'

import { DirectoryConflictError, DirectoryMissingError } from '#cloud/server/auth/directory'
import { userIdText, type CloudDatabase } from '#cloud/server/db'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

import { MINUTE_MS } from '@open-pencil/std/timing'

const uuidSchema = v.pipe(v.string(), v.uuid())
const scope = {
  domain: v.pipe(
    v.string(),
    v.trim(),
    v.toLowerCase(),
    v.maxLength(253),
    v.regex(/^(?:[a-z\d-]{1,63}\.)+[a-z]{2,63}$/)
  ),
  workspaceId: uuidSchema
}
const claimSchema = v.variant('action', [
  v.strictObject({ ...scope, action: v.literal('challenge') }),
  v.strictObject({ ...scope, action: v.literal('review'), id: uuidSchema }),
  v.strictObject({
    ...scope,
    action: v.literal('apply'),
    id: uuidSchema,
    users: v.pipe(v.array(uuidSchema), v.minLength(1), v.maxLength(100))
  })
])
type Storage = Kysely<CloudDatabase>
const validFor = 60 * MINUTE_MS
async function members(db: Storage, workspace: string, domain: string) {
  const people = await db
    .selectFrom('user')
    .innerJoin('account', 'account.userId', 'user.id')
    .where('account.providerId', '=', 'mglabs-proxy')
    .where('user.emailVerified', '=', true)
    .where('user.email', 'like', '%@' + domain)
    .select(['user.id', 'user.email', 'user.banned', 'user.role'])
    .orderBy('user.id')
    .limit(1001)
    .forShare()
    .execute()
  if (people.length > 1000) throw new DirectoryConflictError()
  const existing = await db
    .selectFrom('workspaceMember')
    .innerJoin('user', (join) => join.onRef(userIdText, '=', 'workspaceMember.userId'))
    .where('workspaceMember.workspaceId', '=', workspace)
    .where('user.email', 'like', '%@' + domain)
    .select('user.id')
    .execute()
  const excluded = new Set(existing.map((p) => p.id))
  const candidates: { id: string; email: string }[] = [],
    conflicts: string[] = []
  for (const person of people) {
    if (person.banned || (person.role && person.role !== 'user') || excluded.has(person.id))
      conflicts.push(person.id)
    else candidates.push({ id: person.id, email: person.email })
  }
  return { candidates, conflicts }
}
function txt(id: string, workspaceId: string) {
  return 'mglabs-workspace=' + workspaceId + ';challenge=' + id
}
// Operator-only extension. The identity provider remains authoritative for roles.
// A TXT record grants no rights without a reviewed list and the operator's key.
export async function claimDomain(
  db: Storage,
  input: unknown,
  domains: string[],
  targets: string[],
  resolve: (name: string) => Promise<string[][]>
) {
  const command = v.parse(claimSchema, input)
  const { domain, workspaceId } = command
  if (!domains.includes(domain) || !targets.includes(workspaceId)) throw new DirectoryMissingError()
  const name = '_mglabs-claim.' + domain
  if (command.action === 'challenge') {
    const id = crypto.randomUUID()
    const data = { workspaceId, id, expires: new Date(Date.now() + validFor), reviewed: null }
    await db
      .insertInto('domainClaim')
      .values({ domain, ...data })
      .onConflict((oc) => oc.column('domain').doUpdateSet(data))
      .execute()
    return { name, id, value: txt(id, workspaceId), expires: data.expires }
  }
  const { id } = command
  const records = await resolve(name).catch(() => [])
  if (!records.some((parts) => parts.join('') === txt(id, workspaceId)))
    throw new DirectoryConflictError()
  return db.transaction().execute(async (tx) => {
    const claim = await tx
      .selectFrom('domainClaim')
      .selectAll()
      .where('domain', '=', domain)
      .where('workspaceId', '=', workspaceId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst()
    if (!claim || claim.expires.getTime() <= Date.now()) throw new DirectoryConflictError()
    const review = await members(tx, workspaceId, domain)
    const reviewed = createHash('sha256').update(JSON.stringify(review.candidates)).digest('hex')
    if (command.action === 'review') {
      await tx.updateTable('domainClaim').set({ reviewed }).where('domain', '=', domain).execute()
      return review
    }
    const ids = new Set(command.users)
    if (
      claim.reviewed !== reviewed ||
      ids.size !== command.users.length ||
      review.candidates.filter((c) => ids.has(c.id)).length !== ids.size
    )
      throw new DirectoryConflictError()
    const result = await tx
      .insertInto('workspaceMember')
      .values(command.users.map((userId) => ({ workspaceId, userId, role: 'viewer' as const })))
      .onConflict((oc) => oc.doNothing())
      .returning('userId')
      .execute()
    if (result.length !== ids.size) throw new DirectoryConflictError()
    await tx
      .insertInto('adminAuditEvent')
      .values(
        command.users.map((subjectId) => ({
          id: crypto.randomUUID(),
          subjectId,
          subjectType: 'user',
          actorUserId: 'directory',
          action: 'directory.domain-joined',
          metadata: { workspaceId }
        }))
      )
      .execute()
    await tx.deleteFrom('domainClaim').where('domain', '=', domain).execute()
    return { joined: ids.size }
  })
}
