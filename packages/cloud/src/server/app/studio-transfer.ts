import type { CloudDatabase } from '#cloud/server/db'
import { CLOUD_FEATURE_KEYS } from '#cloud/server/policy/keys'
import type { CloudPolicy } from '#cloud/server/policy/policy'
import { workspacePolicyContext } from '#cloud/server/policy/workspace'
import { createStorageQuotaService, lockStorageAllowance } from '#cloud/server/quota/storage'
import { uniq } from 'es-toolkit'
import type { Transaction } from 'kysely'

type Tx = Transaction<CloudDatabase>
type Team = {
  id: string
  ownerId: string
  parentId: string | null
  mode: 'inherit' | 'password' | 'disabled' | null
}
type Folder = { id: string; name: string; parentId: string | null }
type Rules = { policy: CloudPolicy; deploymentMode: 'official' | 'self-hosted' }
export type Transfer = { type: 'transfer'; id: string; target: string; ownerId: string }

function subtree(folders: Folder[], root: string) {
  const ids = new Set([root])
  for (let count = 0; count < ids.size;) {
    count = ids.size
    for (const f of folders) if (f.parentId && ids.has(f.parentId)) ids.add(f.id)
  }
  return [...ids]
}

async function assets(tx: Tx, ids: string[], from: string, to: string) {
  const revisions = tx.selectFrom('documentRevision').where('documentId', 'in', ids)
  const names = await tx
    .selectFrom('revisionImage')
    .where('revisionId', 'in', revisions.select('id'))
    .selectAll()
    .forUpdate()
    .execute()
  const hashes = uniq(names.map((r) => r.checksum))
  const blobs = await revisions.select('storageObjectId').execute()
  if (hashes.length) {
    // An object can belong to only one workspace. Don't strand a sibling's reference or silently overwrite a copy.
    const images = await tx
      .selectFrom('workspaceImage')
      .where('workspaceId', 'in', [from, to])
      .where('checksum', 'in', hashes)
      .select(['storageObjectId', 'workspaceId'])
      .forUpdate()
      .execute()
    if (images.length !== hashes.length || images.some((i) => i.workspaceId !== from)) return null
    const shared = await tx
      .selectFrom('revisionImage')
      .where('workspaceId', '=', from)
      .where('checksum', 'in', hashes)
      .where('revisionId', 'not in', revisions.select('id'))
      .select('revisionId')
      .executeTakeFirst()
    if (shared) return null
    for (const image of images) blobs.push(image)
  }
  const sizes = blobs.length
    ? await tx
        .selectFrom('storageObject')
        .select('byteSize')
        .where(
          'id',
          'in',
          blobs.map((b) => b.storageObjectId)
        )
        .execute()
    : []
  const bytes = sizes.reduce((sum, s) => sum + Number(s.byteSize), 0)
  return {
    bytes,
    async move() {
      if (!names.length) return
      await tx
        .deleteFrom('revisionImage')
        .where('revisionId', 'in', revisions.select('id'))
        .execute()
      await tx
        .updateTable('workspaceImage')
        .set({ workspaceId: to })
        .where('workspaceId', '=', from)
        .where('checksum', 'in', hashes)
        .execute()
      for (let i = 0; i < names.length; i += 1000)
        await tx
          .insertInto('revisionImage')
          .values(names.slice(i, i + 1000).map((r) => ({ ...r, workspaceId: to })))
          .execute()
    }
  }
}

async function canMove(tx: Tx, from: Team, to: Team, rules: Rules, bytes: number) {
  const source = await workspacePolicyContext(tx, { workspaceId: from.id }, rules)
  const dest = await workspacePolicyContext(tx, { workspaceId: to.id }, rules)
  if (!dest || !source) return false
  const strength = { inherit: 0, password: 1, disabled: 2 }
  if (strength[source.linkRestriction ?? 'inherit'] > strength[dest.linkRestriction ?? 'inherit'])
    return false
  const cap = await rules.policy.number(
    CLOUD_FEATURE_KEYS.maximumStorageBytes,
    Number.MAX_SAFE_INTEGER,
    dest
  )
  const usage = await createStorageQuotaService(tx).account(to.ownerId)
  const held = await tx
    .selectFrom('workspaceStorageUsage')
    .select('committedBytes')
    .where('workspaceId', '=', from.id)
    .forUpdate()
    .executeTakeFirst()
  return (
    Number(held?.committedBytes ?? 0) >= bytes &&
    usage.committedBytes + usage.reservedBytes + bytes <= cap
  )
}

async function revoke(tx: Tx, ids: string[]) {
  for (const table of ['documentGrant', 'documentShare', 'documentInvitation'] as const)
    await tx
      .updateTable(table)
      .set({ revokedAt: new Date() })
      .where('documentId', 'in', ids)
      .where('revokedAt', 'is', null)
      .execute()
  await tx.deleteFrom('documentPresentation').where('documentId', 'in', ids).execute()
  await tx.deleteFrom('presentationUpload').where('documentId', 'in', ids).execute()
  await tx
    .updateTable('documentVersion')
    .set({ publishedBy: null })
    .where('documentId', 'in', ids)
    .execute()
  await tx
    .deleteFrom('linkPass')
    .where('lockId', 'in', tx.selectFrom('linkLock').where('documentId', 'in', ids).select('id'))
    .execute()
}

async function moveDocuments(tx: Tx, ids: string[], to: string) {
  if (!ids.length) return
  await revoke(tx, ids)
  await tx
    .updateTable('document')
    .set((e) => ({
      workspaceId: to,
      collaborationEpoch: e('collaborationEpoch', '+', 1),
      version: e('version', '+', 1),
      updatedAt: new Date()
    }))
    .where('id', 'in', ids)
    .execute()
  await tx
    .updateTable('handoffEvent')
    .set({ workspaceId: to })
    .where('documentId', 'in', ids)
    .execute()
}

export async function transfer(
  tx: Tx,
  user: string,
  from: Team,
  teams: Team[],
  folders: Folder[],
  action: Transfer,
  rules: Rules
) {
  const to = teams.find((t) => t.id === action.target)
  const project = folders.find((f) => f.id === action.id)
  if (
    !project ||
    !to ||
    from.ownerId !== user ||
    to.ownerId !== action.ownerId ||
    to.ownerId === user
  )
    return null
  if ((from.parentId ?? from.id) !== (to.parentId ?? to.id)) return null
  const branch = subtree(folders, project.id)
  const existing = await tx
    .selectFrom('studioFolder')
    .select(['name', 'parentId'])
    .where('workspaceId', '=', to.id)
    .execute()
  if (
    existing.length + branch.length > 500 ||
    existing.some((f) => !f.parentId && f.name === project.name)
  )
    return null
  const docs = await tx
    .selectFrom('document')
    .where(
      'id',
      'in',
      tx.selectFrom('studioItem').select('documentId').where('folderId', 'in', branch)
    )
    .select(['id', 'workspaceId', 'deletedAt', 'disabledAt'])
    .orderBy('id')
    .forUpdate()
    .execute()
  if (!docs.length || docs.some((d) => d.workspaceId !== from.id || d.deletedAt || d.disabledAt))
    return null
  const ids = docs.map((d) => d.id)
  const active = await tx
    .selectFrom('upload')
    .where('documentId', 'in', ids)
    .where('status', 'in', ['pending', 'finalizing'])
    .select('id')
    .executeTakeFirst()
  if (active) return null
  for (const id of [from.ownerId, to.ownerId].toSorted()) await lockStorageAllowance(tx, id)
  const files = await assets(tx, ids, from.id, to.id)
  if (!files || !(await canMove(tx, from, to, rules, files.bytes))) return null
  // All rejection paths precede the first write. An exception after this point rolls back the whole operation.
  await files.move()
  if (files.bytes) {
    await tx
      .updateTable('workspaceStorageUsage')
      .set((e) => ({
        committedBytes: e('committedBytes', '-', files.bytes),
        updatedAt: new Date()
      }))
      .where('workspaceId', '=', from.id)
      .execute()
    await tx
      .insertInto('workspaceStorageUsage')
      .values({ workspaceId: to.id, committedBytes: files.bytes })
      .onConflict((o) =>
        o.column('workspaceId').doUpdateSet((e) => ({
          committedBytes: e('workspaceStorageUsage.committedBytes', '+', files.bytes),
          updatedAt: new Date()
        }))
      )
      .execute()
  }
  await moveDocuments(tx, ids, to.id)
  await tx
    .updateTable('studioFolder')
    .set({ parentId: null })
    .where('id', '=', project.id)
    .execute()
  await tx
    .updateTable('studioFolder')
    .set({ workspaceId: to.id })
    .where('id', 'in', branch)
    .execute()
  const revision = crypto.randomUUID()
  await tx
    .insertInto('studioTeam')
    .values({ workspaceId: to.id, mode: to.mode ?? 'inherit', parentId: to.parentId, revision })
    .onConflict((o) => o.column('workspaceId').doUpdateSet({ revision }))
    .execute()
  return ids
}
