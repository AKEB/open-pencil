import { userIdText, type CloudDatabase } from '#cloud/server/db'
import type { Kysely, Transaction } from 'kysely'
import * as v from 'valibot'

import { proxyIdentitySchema, type ProxyIdentity } from './schema'

const defaultsSchema = v.pipe(
  v.array(
    v.strictObject({
      domain: v.pipe(v.string(), v.trim(), v.toLowerCase()),
      workspaceId: v.pipe(v.string(), v.uuid())
    })
  ),
  v.minLength(1),
  v.maxLength(128)
)
export function defaultTeams(source: string | undefined, domains?: string[]) {
  const teams = new Map<string, string>()
  if (source === undefined) return teams
  const rules = v.parse(v.pipe(v.string(), v.parseJson(), defaultsSchema), source)
  for (const rule of rules) {
    if (!domains?.includes(rule.domain) || teams.has(rule.domain))
      throw new Error('Invalid or duplicate default workspace domain')
    teams.set(rule.domain, rule.workspaceId)
  }
  return teams
}

export async function validateTeams(database: Kysely<CloudDatabase>, teams: Map<string, string>) {
  const ids = new Set(teams.values())
  if (!ids.size) return
  const spaces = await database
    .selectFrom('workspace')
    .select('id')
    .where('id', 'in', [...ids])
    .execute()
  if (spaces.length !== ids.size) throw new Error('Unknown default workspace')
}
export function assignDefaultTeam(database: Kysely<CloudDatabase>, teams: Map<string, string>) {
  return async (userId: string, identity: ProxyIdentity) => {
    const workspaceId = teams.get(identity.email.slice(identity.email.lastIndexOf('@') + 1))
    if (!workspaceId) return
    await database.transaction().execute(async (tx) => {
      const inserted = await tx
        .insertInto('workspaceMember')
        .values({ workspaceId, userId, role: 'viewer' })
        .onConflict((c) => c.columns(['workspaceId', 'userId']).doNothing())
        .returning('userId')
        .executeTakeFirst()
      if (inserted) await audit(tx, userId, 'directory.joined', { workspaceId })
    })
  }
}

const mappingSchema = v.pipe(
  v.array(
    v.strictObject({
      value: v.pipe(v.string(), v.nonEmpty(), v.maxLength(128)),
      role: v.picklist(['viewer', 'editor']),
      viewerValue: v.optional(v.pipe(v.string(), v.nonEmpty(), v.maxLength(128))),
      workspaceId: v.pipe(v.string(), v.uuid())
    })
  ),
  v.minLength(1),
  v.maxLength(100)
)
const resourceSchema = v.object({
  schemas: v.pipe(v.array(v.string()), v.includes('urn:ietf:params:scim:schemas:core:2.0:User')),
  userName: v.string(),
  active: v.boolean(),
  emails: v.pipe(
    v.array(v.object({ primary: v.optional(v.boolean()), value: v.string() })),
    v.maxLength(32)
  ),
  roles: v.pipe(v.array(v.object({ value: v.string() })), v.maxLength(100))
})
const listSchema = v.object({
  schemas: v.pipe(
    v.array(v.string()),
    v.includes('urn:ietf:params:scim:api:messages:2.0:ListResponse')
  ),
  totalResults: v.pipe(v.number(), v.integer()),
  Resources: v.pipe(v.array(resourceSchema), v.minLength(1), v.maxLength(250))
})
type Tx = Transaction<CloudDatabase>
type Resource = v.InferOutput<typeof resourceSchema>
type Mapping = v.InferOutput<typeof mappingSchema>
const reason = 'directory-inactive'
export class DirectoryConflictError extends Error {
  constructor() {
    super('Directory conflict. Verify identity, roles, account state and ownership.')
    this.name = 'DirectoryConflictError'
  }
}
async function audit(tx: Tx, userId: string, action: string, metadata: Record<string, unknown>) {
  await tx
    .insertInto('adminAuditEvent')
    .values({
      id: crypto.randomUUID(),
      actorUserId: 'directory',
      action,
      subjectType: 'user',
      subjectId: userId,
      metadata
    })
    .execute()
}
function identityOf(person: Resource) {
  const primary = person.emails.filter((item) => item.primary)
  if (primary.length !== 1) throw new DirectoryConflictError()
  return v.parse(proxyIdentitySchema, { login: person.userName, email: primary.at(0)?.value })
}
async function resolveAccount(tx: Tx, identity: ProxyIdentity) {
  const users = await tx
    .selectFrom('user')
    .innerJoin('account', 'account.userId', 'user.id')
    .where('account.providerId', '=', 'mglabs-proxy')
    .where('account.accountId', '=', identity.login)
    .where('user.email', '=', identity.email)
    .where('user.emailVerified', '=', true)
    .select(['user.id', 'user.role', 'user.banned', 'user.banReason'])
    .forUpdate()
    .execute()
  const user = users.at(0)
  if (
    users.length !== 1 ||
    !user ||
    (user.role && user.role !== 'user') ||
    (user.banned && user.banReason !== reason)
  )
    throw new DirectoryConflictError()
  return user
}
async function restrictAccess(tx: Tx, userId: string, active: boolean) {
  await tx
    .updateTable('user')
    .set({
      banned: !active,
      banReason: active ? null : reason,
      banExpires: null,
      updatedAt: new Date()
    })
    .where('id', '=', userId)
    .execute()
  await tx.deleteFrom('session').where('userId', '=', userId).execute()
  await tx.deleteFrom('apikey').where('referenceId', '=', userId).execute()
  await tx.deleteFrom('oauthAccessToken').where('userId', '=', userId).execute()
  await tx.deleteFrom('oauthRefreshToken').where('userId', '=', userId).execute()
  await tx.deleteFrom('deviceCode').where('userId', '=', userId).execute()
}
async function revokeDirectAccess(tx: Tx, userId: string, workspaceId: string) {
  const now = new Date()
  await tx
    .updateTable('documentGrant')
    .set({ revokedAt: now, updatedAt: now })
    .where('userId', '=', userId)
    .where('revokedAt', 'is', null)
    .where(
      'documentId',
      'in',
      tx.selectFrom('document').select('id').where('workspaceId', '=', workspaceId)
    )
    .execute()
}
function acceptsRole(rules: Mapping, value: string) {
  return rules.some((rule) => rule.value === value || rule.viewerValue === value)
}
function checkViewerRoles(rules: Mapping) {
  const names = new Set(rules.map((rule) => rule.value))
  for (const rule of rules) {
    if (!rule.viewerValue) continue
    if (rule.role !== 'editor' || names.has(rule.viewerValue)) throw new DirectoryConflictError()
    names.add(rule.viewerValue)
  }
}
function requestedRole(rule: Mapping[number], roles: Set<string>, active: boolean) {
  if (!active) return null
  if (rule.viewerValue && roles.has(rule.viewerValue)) {
    if (roles.has(rule.value)) throw new DirectoryConflictError()
    return 'viewer'
  }
  return roles.has(rule.value) ? rule.role : null
}
async function reconcile(tx: Tx, person: Resource, rules: Mapping, apply: boolean) {
  const identity = identityOf(person)
  const user = await resolveAccount(tx, identity)
  const userId = user.id
  const roles = new Set(person.roles.map((x) => x.value))
  if (person.roles.some((item) => !acceptsRole(rules, item.value)))
    throw new DirectoryConflictError()
  const changes = []
  for (const rule of rules) {
    const { workspaceId } = rule
    const membership = await tx
      .selectFrom('workspaceMember')
      .select('role')
      .where('workspaceId', '=', workspaceId)
      .where('userId', '=', userId)
      .forUpdate()
      .executeTakeFirst()
    if (membership?.role === 'admin') throw new DirectoryConflictError()
    const before = membership?.role ?? null
    const after = requestedRole(rule, roles, person.active)
    if (before === after) continue
    changes.push({ workspaceId, before, after })
    if (!apply) continue
    if (before === 'editor' || !after) await revokeDirectAccess(tx, userId, workspaceId)
    if (after)
      await tx
        .insertInto('workspaceMember')
        .values({ workspaceId, userId, role: after })
        .onConflict((c) => c.columns(['workspaceId', 'userId']).doUpdateSet({ role: after }))
        .execute()
    else
      await tx
        .deleteFrom('workspaceMember')
        .where('workspaceId', '=', workspaceId)
        .where('userId', '=', userId)
        .execute()
  }
  const statusChanged = Boolean(user.banned) === person.active
  if (!statusChanged && !changes.length) return 0
  if (apply) {
    if (statusChanged) await restrictAccess(tx, userId, person.active)
    await audit(tx, userId, 'directory.synchronized', { active: person.active, changes })
  }
  return 1
}

/** Only listed users and explicitly managed workspaces are authoritative. Missing people are untouched. */
export async function importDirectory(
  database: Kysely<CloudDatabase>,
  mapping: unknown,
  input: unknown,
  apply: boolean,
  domains?: string[]
) {
  const rules = v
    .parse(mappingSchema, mapping)
    .toSorted((a, b) => a.workspaceId.localeCompare(b.workspaceId))
  checkViewerRoles(rules)
  const list = v.parse(listSchema, input)
  const ids = new Set(rules.map((item) => item.workspaceId))
  const names = list.Resources.map((person) => {
    const { login, email } = identityOf(person)
    if (person.active && domains && !domains.includes(email.slice(email.lastIndexOf('@') + 1)))
      throw new DirectoryConflictError()
    return login
  })
  if (
    ids.size !== rules.length ||
    list.totalResults !== list.Resources.length ||
    new Set(names).size !== names.length
  )
    throw new DirectoryConflictError()
  return database
    .transaction()
    .setIsolationLevel('serializable')
    .execute(async (tx) => {
      const spaces = await tx
        .selectFrom('workspace')
        .select('id')
        .where('id', 'in', [...ids])
        .execute()
      if (spaces.length !== rules.length) throw new DirectoryConflictError()
      let changes = 0
      for (const person of list.Resources.toSorted((a, b) => a.userName.localeCompare(b.userName)))
        changes += await reconcile(tx, person, rules, apply)
      return { applied: apply, changes, checked: names.length }
    })
}

// The push adapter shares the file importer's identity, ownership and audit rules.
export function managedTeams(input: unknown) {
  const rules = v.parse(mappingSchema, input)
  checkViewerRoles(rules)
  if (
    new Set(rules.map((r) => r.workspaceId)).size !== rules.length ||
    new Set(rules.map((r) => r.value)).size !== rules.length
  )
    throw new DirectoryConflictError()
  return rules
}

export class DirectoryMissingError extends Error {
  override name = 'DirectoryMissingError'
}
export class InvalidChangeError extends Error {
  override name = 'InvalidChangeError'
}

type Change = { active?: boolean; roles?: string[]; group?: { value: string; add: boolean } }
export function accountDirectory(db: Kysely<CloudDatabase>, rules: Mapping, domains: string[]) {
  if (!domains.length) throw new DirectoryConflictError()
  function users(tx: Kysely<CloudDatabase>) {
    return tx
      .selectFrom('user')
      .innerJoin('account', 'account.userId', 'user.id')
      .where('account.providerId', '=', 'mglabs-proxy')
      .where('user.emailVerified', '=', true)
      .where((eb) => eb.or(domains.map((domain) => eb('user.email', 'like', '%@' + domain))))
      .where((eb) => eb.or([eb('user.role', 'is', null), eb('user.role', '=', 'user')]))
      .select([
        'user.id',
        'user.email',
        'account.accountId as login',
        'user.banned',
        'user.banReason'
      ])
  }
  async function person(tx: Kysely<CloudDatabase>, lookup: { id: string } | { login: string }) {
    const rows = await users(tx)
      .where(
        'id' in lookup ? 'user.id' : 'account.accountId',
        '=',
        'id' in lookup ? lookup.id : lookup.login
      )
      .limit(2)
      .execute()
    const row = rows[0]
    if (
      !row ||
      rows.length !== 1 ||
      !domains.includes(row.email.slice(row.email.lastIndexOf('@') + 1))
    )
      throw new DirectoryMissingError()
    const memberships = await tx
      .selectFrom('workspaceMember')
      .select(['workspaceId', 'role'])
      .where('userId', '=', row.id)
      .where(
        'workspaceId',
        'in',
        rules.map((r) => r.workspaceId)
      )
      .execute()
    const roles = rules.flatMap((r) => {
      const m = memberships.find((item) => item.workspaceId === r.workspaceId)
      if (m?.role === r.role) return [{ value: r.value }]
      if (m?.role === 'viewer' && r.viewerValue) return [{ value: r.viewerValue }]
      return []
    })
    return {
      id: row.id,
      userName: row.login,
      active: !row.banned,
      emails: [{ value: row.email, primary: true }],
      roles,
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User']
    }
  }
  return {
    async create(input: unknown) {
      const resource = v.parse(resourceSchema, input)
      const { login, email } = identityOf(resource)
      if (!domains.includes(email.slice(email.lastIndexOf('@') + 1))) throw new InvalidChangeError()
      return db.transaction().execute(async (tx) => {
        const existing = await tx
          .selectFrom('account')
          .select('id')
          .where('providerId', '=', 'mglabs-proxy')
          .where('accountId', '=', login)
          .executeTakeFirst()
        if (existing) throw new DirectoryConflictError()
        const id = crypto.randomUUID()
        const created = await tx
          .insertInto('user')
          .values({ id, name: login, email, emailVerified: true, image: null })
          .onConflict((c) => c.doNothing())
          .returning('id')
          .executeTakeFirst()
        if (!created) throw new DirectoryConflictError()
        const now = new Date()
        const account = await tx
          .insertInto('account')
          .values({
            id: crypto.randomUUID(),
            userId: id,
            providerId: 'mglabs-proxy',
            accountId: login,
            createdAt: now,
            updatedAt: now
          })
          .onConflict((c) => c.doNothing())
          .returning('id')
          .executeTakeFirst()
        if (!account) throw new DirectoryConflictError()
        await reconcile(tx, resource, rules, true)
        await audit(tx, id, 'directory.created', { active: resource.active })
        return person(tx, { id })
      })
    },
    read: (lookup: { id: string } | { login: string }) => person(db, lookup),
    async group(workspaceId: string) {
      const rule = rules.find((r) => r.workspaceId === workspaceId)
      if (!rule) throw new DirectoryMissingError()
      const records = await users(db)
        .where(
          userIdText,
          'in',
          db
            .selectFrom('workspaceMember')
            .select('userId')
            .where('workspaceId', '=', workspaceId)
            .where('role', '=', rule.role)
        )
        .orderBy('user.id')
        .limit(1001)
        .execute()
      if (records.length > 1000) throw new DirectoryConflictError()
      return {
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
        id: workspaceId,
        displayName: rule.value,
        members: records.map((row) => ({ value: row.id }))
      }
    },
    async change(ids: string[], change: Change) {
      if (change.roles?.some((name) => !acceptsRole(rules, name))) throw new InvalidChangeError()
      await db
        .transaction()
        .setIsolationLevel('serializable')
        .execute(async (tx) => {
          for (const id of ids.toSorted()) {
            const before = await person(tx, { id })
            if (change.group && !before.active) throw new DirectoryConflictError()
            const roles = new Set(change.roles ?? before.roles.map((r) => r.value))
            if (change.group) {
              if (change.group.add) {
                const alias = rules.find((r) => r.value === change.group?.value)?.viewerValue
                if (alias) roles.delete(alias)
                roles.add(change.group.value)
              } else roles.delete(change.group.value)
            }
            const active = change.active ?? before.active
            if (!active && change.roles?.length) throw new InvalidChangeError()
            let scope = rules
            if (change.group) scope = rules.filter((r) => r.value === change.group?.value)
            else if (active && !change.roles) scope = []
            const nextRoles = Array.from(roles).filter((name) => acceptsRole(scope, name))
            await reconcile(
              tx,
              { ...before, active, roles: nextRoles.map((value) => ({ value })) },
              scope,
              true
            )
          }
        })
    }
  }
}
