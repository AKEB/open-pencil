import type {
  CreateDocumentShareInput,
  DocumentPermission,
  DocumentShare,
  ResolveDocumentShareInput,
  UpdateDocumentShareInput
} from '#cloud/contract'
import type { CloudActor } from '#cloud/server/auth'
import type { CloudDatabase } from '#cloud/server/db'
import { DocumentForbiddenError, DocumentNotFoundError } from '#cloud/server/documents/errors'
import { CLOUD_FEATURE_KEYS } from '#cloud/server/policy/keys'
import type { CloudPolicy } from '#cloud/server/policy/policy'
import { workspacePolicyContext } from '#cloud/server/policy/workspace'
import type { Kysely, UpdateObject } from 'kysely'

import { randomHex } from '@open-pencil/std/random'

import { advanceCollaborationEpoch, requireSharingAccess } from '../access'
import { shareContract } from '../contracts'
import { capabilityHashMatches, hashCapability } from '../crypto'
import { DocumentShareInvalidError, DocumentShareSignInRequiredError } from '../errors'
import {
  protectedLink,
  requiresPassword,
  hasPass,
  replaceLock,
  passwordVerifier,
  unlock
} from '../password'
import { createSharingPolicy } from '../policy'
import { anyBanned } from '../suspended'

const SHARE_SECRET_BYTES = 24

export type DocumentShareCapability = {
  share: DocumentShare
  secret: string
  path: string
}

export type ResolvedSharePrincipal =
  | { kind: 'user'; userId: string; name: string; email: string }
  | { kind: 'guest'; guestId: string; name: string }

export type ResolvedDocumentShare = {
  accessSecret?: string
  documentId: string
  /** What this person may do: the link's permission, or view for a guest who may not edit. */
  permission: DocumentPermission
  /** What the link lets someone signed in to the server do. */
  linkPermission: DocumentPermission
  principal: ResolvedSharePrincipal
  roomEpoch: number
}

export type CapabilityServiceOptions = {
  shareLifetimeDays?: number
  policy?: CloudPolicy
  deploymentMode?: 'official' | 'self-hosted'
}

export function createCapabilityService(
  database: Kysely<CloudDatabase>,
  options: CapabilityServiceOptions
) {
  function expiry(createdAt: Date | string, requested?: Date | string | null) {
    const limit = options.shareLifetimeDays
      ? new Date(createdAt).getTime() + options.shareLifetimeDays * 86400000
      : Infinity
    const time = Math.min(limit, requested ? new Date(requested).getTime() : Infinity)
    return time === Infinity ? null : new Date(time)
  }
  function effectiveShare(row: Parameters<typeof shareContract>[0]) {
    return shareContract({ ...row, expiresAt: expiry(row.createdAt, row.expiresAt) })
  }
  const mandatory = (documentId: string) =>
    requiresPassword(database, options.policy, documentId, options.deploymentMode)
  async function requireProtection(documentId: string, shareId?: string, password?: string) {
    if (password !== undefined) return passwordVerifier(password)
    if ((await mandatory(documentId)) && (!shareId || !(await protectedLink(database, shareId))))
      throw new DocumentForbiddenError()
    return undefined
  }
  async function describe(row: Parameters<typeof shareContract>[0]) {
    return (await protectedLink(database, row.id))
      ? { ...effectiveShare(row), protected: true }
      : effectiveShare(row)
  }
  const sharingPolicy = createSharingPolicy(database, options)

  /**
   * What a guest may do through a link: edit only where guests may edit, otherwise view where
   * guests may view, so an edit link still shows the document to someone not signed in. `null`
   * means the guest signs in first. Without a policy, guests get the link's own permission.
   */
  async function guestPermission(
    documentId: string,
    linkPermission: DocumentPermission
  ): Promise<DocumentPermission | null> {
    const policy = options.policy
    if (!policy) return linkPermission
    // A workspace takes its owner's plan.
    const context = await workspacePolicyContext(
      database,
      { documentId },
      { deploymentMode: options.deploymentMode ?? 'self-hosted' }
    )
    if (!context) return null
    if (
      linkPermission === 'edit' &&
      (await policy.boolean(CLOUD_FEATURE_KEYS.guestEdit, false, context))
    ) {
      return 'edit'
    }
    return (await policy.boolean(CLOUD_FEATURE_KEYS.guestView, false, context)) ? 'view' : null
  }

  async function authorize(
    shareId: string,
    input: ResolveDocumentShareInput,
    documentId: string,
    secretHash: string
  ) {
    const protectedShare = await protectedLink(database, shareId)
    if (!protectedShare && (await mandatory(documentId))) throw new DocumentShareInvalidError()
    let accessSecret: string | undefined
    if (protectedShare && capabilityHashMatches(secretHash, input.secret)) {
      if (!input.password) throw new DocumentForbiddenError()
      accessSecret = await unlock(database, shareId, input.password)
    }
    return accessSecret
  }
  async function updateActiveShare(
    userId: string,
    documentId: string,
    shareId: string,
    changes: UpdateObject<CloudDatabase, 'documentShare'>
  ) {
    await requireSharingAccess(database, userId, documentId)
    const row = await database
      .updateTable('documentShare')
      .set(changes)
      .where('id', '=', shareId)
      .where('documentId', '=', documentId)
      .where('revokedAt', 'is', null)
      .returningAll()
      .executeTakeFirst()
    if (!row) throw new DocumentNotFoundError()
    return row
  }

  return {
    async listShares(userId: string, documentId: string): Promise<DocumentShare[]> {
      await requireSharingAccess(database, userId, documentId)
      const rows = await database
        .selectFrom('documentShare')
        .selectAll()
        .where('documentId', '=', documentId)
        .where('revokedAt', 'is', null)
        .orderBy('createdAt', 'desc')
        .execute()
      if (!rows.length) return []
      const locked = new Set(
        (
          await database
            .selectFrom('linkLock')
            .select('id')
            .where('documentId', '=', documentId)
            .execute()
        ).map((r) => r.id)
      )
      return rows.map((r) =>
        locked.has(r.id) ? { ...effectiveShare(r), protected: true } : effectiveShare(r)
      )
    },

    async createShare(
      userId: string,
      documentId: string,
      input: CreateDocumentShareInput
    ): Promise<DocumentShareCapability> {
      await requireSharingAccess(database, userId, documentId)
      await sharingPolicy.requireCapabilityLink({ actorId: userId, documentId })
      const verifier = await requireProtection(documentId, undefined, input.password)
      const id = crypto.randomUUID()
      const createdAt = new Date()
      const secret = randomHex(SHARE_SECRET_BYTES)
      const row = await database.transaction().execute(async (transaction) => {
        const document = await transaction
          .selectFrom('document')
          .select('collaborationEpoch')
          .where('id', '=', documentId)
          .forUpdate()
          .executeTakeFirstOrThrow()
        if (verifier) await replaceLock(transaction, id, documentId, verifier)
        return transaction
          .insertInto('documentShare')
          .values({
            id,
            documentId,
            permission: input.permission,
            secretHash: hashCapability(secret),
            roomEpoch: document.collaborationEpoch,
            createdBy: userId,
            createdAt,
            expiresAt: expiry(createdAt, input.expiresAt),
            revokedAt: null,
            lastUsedAt: null
          })
          .returningAll()
          .executeTakeFirstOrThrow()
      })
      return { share: await describe(row), secret, path: `/share/${id}#${secret}` }
    },

    async updateShare(
      userId: string,
      documentId: string,
      shareId: string,
      input: UpdateDocumentShareInput
    ): Promise<DocumentShare> {
      // Authorization comes first, so a caller without access learns nothing about the share
      // or the document's link policy.
      await requireSharingAccess(database, userId, documentId)
      const current = await database
        .selectFrom('documentShare')
        .select(['id', 'createdAt'])
        .where('id', '=', shareId)
        .where('documentId', '=', documentId)
        .where('revokedAt', 'is', null)
        .executeTakeFirst()
      if (!current) throw new DocumentNotFoundError()
      await sharingPolicy.requireCapabilityLink({ actorId: userId, documentId })
      const changes: UpdateObject<CloudDatabase, 'documentShare'> = { updatedAt: new Date() }
      if (input.permission) changes.permission = input.permission
      if (input.expiresAt !== undefined) {
        changes.expiresAt = expiry(current.createdAt, input.expiresAt)
      }
      const verifier = await requireProtection(documentId, shareId, input.password)
      if (!verifier) return describe(await updateActiveShare(userId, documentId, shareId, changes))
      const updated = await database.transaction().execute(async (tx) => {
        await requireSharingAccess(tx, userId, documentId)
        await advanceCollaborationEpoch(tx, documentId)
        const { collaborationEpoch } = await tx
          .selectFrom('document')
          .select('collaborationEpoch')
          .where('id', '=', documentId)
          .executeTakeFirstOrThrow()
        const result = await tx
          .updateTable('documentShare')
          .set(changes)
          .set({ roomEpoch: collaborationEpoch })
          .where('id', '=', shareId)
          .where('documentId', '=', documentId)
          .where('revokedAt', 'is', null)
          .returningAll()
          .executeTakeFirst()
        if (!result) throw new DocumentNotFoundError()
        await replaceLock(tx, shareId, documentId, verifier)
        return result
      })
      return describe(updated)
    },

    async rotateShare(
      userId: string,
      documentId: string,
      shareId: string
    ): Promise<DocumentShareCapability> {
      await requireSharingAccess(database, userId, documentId)
      await sharingPolicy.requireCapabilityLink({ actorId: userId, documentId })
      await requireProtection(documentId, shareId)
      const secret = randomHex(SHARE_SECRET_BYTES)
      const row = await database.transaction().execute(async (transaction) => {
        await requireSharingAccess(transaction, userId, documentId)
        const document = await transaction
          .selectFrom('document')
          .select('collaborationEpoch')
          .where('id', '=', documentId)
          .forUpdate()
          .executeTakeFirstOrThrow()
        const secured = await protectedLink(transaction, shareId)
        if (secured) await advanceCollaborationEpoch(transaction, documentId)
        const updated = await transaction
          .updateTable('documentShare')
          .set({
            secretHash: hashCapability(secret),
            roomEpoch: document.collaborationEpoch + (secured ? 1 : 0),
            updatedAt: new Date()
          })
          .where('id', '=', shareId)
          .where('documentId', '=', documentId)
          .where('revokedAt', 'is', null)
          .returningAll()
          .executeTakeFirst()
        if (!updated) throw new DocumentNotFoundError()
        if (secured) {
          await transaction
            .selectFrom('linkLock')
            .select('id')
            .where('id', '=', shareId)
            .forUpdate()
            .execute()
          await transaction.deleteFrom('linkPass').where('lockId', '=', shareId).execute()
        }
        return updated
      })
      return { share: await describe(row), secret, path: `/share/${shareId}#${secret}` }
    },

    async revokeShare(userId: string, documentId: string, shareId: string): Promise<void> {
      await database.transaction().execute(async (transaction) => {
        await requireSharingAccess(transaction, userId, documentId)
        const result = await transaction
          .updateTable('documentShare')
          .set({ revokedAt: new Date(), updatedAt: new Date() })
          .where('id', '=', shareId)
          .where('documentId', '=', documentId)
          .where('revokedAt', 'is', null)
          .executeTakeFirst()
        if (Number(result.numUpdatedRows) === 0) throw new DocumentNotFoundError()
        await transaction.deleteFrom('linkLock').where('id', '=', shareId).execute()
        await advanceCollaborationEpoch(transaction, documentId)
      })
    },

    async resolveShare(
      shareId: string,
      input: ResolveDocumentShareInput,
      actor?: CloudActor
    ): Promise<ResolvedDocumentShare> {
      const row = await database
        .selectFrom('documentShare')
        .innerJoin('document', 'document.id', 'documentShare.documentId')
        .select([
          'documentShare.id',
          'documentShare.documentId',
          'documentShare.permission',
          'documentShare.secretHash',
          'documentShare.roomEpoch',
          'documentShare.createdAt',
          'documentShare.expiresAt',
          'documentShare.createdBy as linkMaker',
          'document.createdBy as documentMaker'
        ])
        .where('documentShare.id', '=', shareId)
        .where('documentShare.revokedAt', 'is', null)
        .where('document.deletedAt', 'is', null)
        // A document an administrator took down opens for nobody.
        .where('document.disabledAt', 'is', null)
        .executeTakeFirst()
      if (
        !row ||
        (!capabilityHashMatches(row.secretHash, input.secret) &&
          !(await hasPass(database, shareId, input.secret))) ||
        (expiry(row.createdAt, row.expiresAt)?.getTime() ?? Infinity) <= Date.now() ||
        (await anyBanned(database, [row.linkMaker, row.documentMaker]))
      ) {
        throw new DocumentShareInvalidError()
      }
      if (options.policy) {
        const context = await workspacePolicyContext(
          database,
          { documentId: row.documentId },
          { actorId: actor?.userId, deploymentMode: options.deploymentMode ?? 'self-hosted' }
        )
        if (!context || !(await options.policy.boolean(CLOUD_FEATURE_KEYS.links, false, context)))
          throw new DocumentShareInvalidError()
      }
      const permission = actor
        ? row.permission
        : await guestPermission(row.documentId, row.permission)
      if (!permission) {
        // Guests are not let in here; people signed in to the server are.
        throw new DocumentShareSignInRequiredError()
      }
      const accessSecret = await authorize(shareId, input, row.documentId, row.secretHash)
      const refreshed = await database
        .updateTable('documentShare')
        .set({ lastUsedAt: new Date() })
        .where('id', '=', shareId)
        .where('revokedAt', 'is', null)
        .where('roomEpoch', '=', row.roomEpoch)
        .where('secretHash', '=', row.secretHash)
        .executeTakeFirst()
      if (!Number(refreshed.numUpdatedRows)) throw new DocumentShareInvalidError()
      return {
        ...(accessSecret ? { accessSecret } : {}),
        documentId: row.documentId,
        permission,
        linkPermission: row.permission,
        principal: actor
          ? { kind: 'user', userId: actor.userId, name: actor.name, email: actor.email }
          : {
              kind: 'guest',
              guestId: input.guestId ?? crypto.randomUUID(),
              name: input.guestName ?? 'Guest'
            },
        roomEpoch: row.roomEpoch
      }
    }
  }
}

export type CapabilityService = ReturnType<typeof createCapabilityService>
