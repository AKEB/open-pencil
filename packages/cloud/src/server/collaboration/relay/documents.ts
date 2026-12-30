import type { CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { CLOUD_FEATURE_KEYS } from '#cloud/server/policy/keys'
import type { CloudPolicy } from '#cloud/server/policy/policy'
import { workspacePolicyContext } from '#cloud/server/policy/workspace'
import { protectedLink } from '#cloud/server/sharing/password'
import { anyBanned } from '#cloud/server/sharing/suspended'
import type { Kysely } from 'kysely'

import type { CollaborationRelayOptions } from './options'

/**
 * The relay's lookups of a document: its participant limit under `policy`, none while it is taken
 * down, its epoch, and its collaboration format.
 */
export function relayDocumentLookups(
  database: Kysely<CloudDatabase>,
  policy: CloudPolicy,
  deploymentMode: 'official' | 'self-hosted',
  shareLifetimeDays?: number
): Pick<
  CollaborationRelayOptions,
  'maximumParticipants' | 'currentRoomFormat' | 'currentRoomEpoch' | 'stillAllowed'
> {
  async function allowedLink(
    context: Awaited<ReturnType<typeof workspacePolicyContext>>,
    shareId: string,
    passDigest?: string
  ) {
    if (!context || !(await policy.boolean(CLOUD_FEATURE_KEYS.links, false, context))) return false
    if (!(await protectedLink(database, shareId)))
      return !(await policy.boolean(CLOUD_FEATURE_KEYS.linkPassword, false, context))
    return (
      !!passDigest &&
      !!(await database
        .selectFrom('linkPass')
        .select('digest')
        .where('lockId', '=', shareId)
        .where('digest', '=', passDigest)
        .where('expires', '>', new Date())
        .executeTakeFirst())
    )
  }
  return {
    async stillAllowed({ documentId, principal, permission, shareId, sessionId, passDigest }) {
      if (sessionId) {
        if (principal.kind !== 'user') return false
        const session = await database
          .selectFrom('session')
          .innerJoin('user', 'user.id', 'session.userId')
          .select('session.id')
          .where('session.id', '=', sessionId)
          .where('session.userId', '=', principal.userId)
          .where('session.expiresAt', '>', new Date())
          .where((eb) =>
            eb.or([
              eb('user.banned', 'is', null),
              eb('user.banned', '=', false),
              eb('user.banExpires', '<=', new Date())
            ])
          )
          .executeTakeFirst()
        if (!session) return false
      }
      if (shareId) {
        const link = await database
          .selectFrom('documentShare')
          .innerJoin('document', 'document.id', 'documentShare.documentId')
          .select([
            'documentShare.permission',
            'documentShare.createdAt',
            'documentShare.createdBy as issuer',
            'document.createdBy as author'
          ])
          .where('documentShare.id', '=', shareId)
          .where('documentShare.documentId', '=', documentId)
          .where('documentShare.revokedAt', 'is', null)
          .where('document.deletedAt', 'is', null)
          .where('document.disabledAt', 'is', null)
          .where((eb) =>
            eb.or([
              eb('documentShare.expiresAt', 'is', null),
              eb('documentShare.expiresAt', '>', new Date())
            ])
          )
          .executeTakeFirst()
        if (
          link &&
          shareLifetimeDays &&
          new Date(link.createdAt).getTime() + shareLifetimeDays * 86400000 <= Date.now()
        )
          return false
        if (!link || (permission === 'edit' && link.permission !== 'edit')) return false
        if (await anyBanned(database, [link.issuer, link.author])) return false
        const context = await workspacePolicyContext(
          database,
          { documentId },
          { deploymentMode, actorId: principal.kind === 'user' ? principal.userId : undefined }
        )
        if (!context || !(await allowedLink(context, shareId, passDigest))) return false
        if (principal.kind === 'user') return true
        return policy.boolean(
          permission === 'edit' ? CLOUD_FEATURE_KEYS.guestEdit : CLOUD_FEATURE_KEYS.guestView,
          false,
          context
        )
      }
      if (principal.kind !== 'user') return false
      const access = await resolveDocumentAccess(database, principal.userId, documentId)
      return !!access && (permission === 'view' || access.permission === 'edit')
    },
    async maximumParticipants(documentId) {
      // A taken-down document's room takes nobody, even with a ticket issued before.
      const open = await database
        .selectFrom('document')
        .select('id')
        .where('id', '=', documentId)
        .where('disabledAt', 'is', null)
        .executeTakeFirst()
      if (!open) return 0
      const context = await workspacePolicyContext(database, { documentId }, { deploymentMode })
      if (!context) return 0
      const limit = await policy.number(CLOUD_FEATURE_KEYS.maximumParticipants, -1, context)
      return limit < 0 ? null : limit
    },
    async currentRoomEpoch(documentId) {
      const document = await database
        .selectFrom('document')
        .select('collaborationEpoch')
        .where('id', '=', documentId)
        .executeTakeFirst()
      return document?.collaborationEpoch ?? null
    },
    async currentRoomFormat(documentId) {
      const document = await database
        .selectFrom('document')
        .select('collaborationFormat')
        .where('id', '=', documentId)
        .executeTakeFirst()
      return document?.collaborationFormat ?? 0
    }
  }
}
