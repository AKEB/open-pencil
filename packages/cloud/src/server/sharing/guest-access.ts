import type { CloudDatabase } from '#cloud/server/db'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

// Server operator only. Email invitations and direct grants are personal.
// Bearer links and team membership have different owners and must not be touched.
export async function guestAccess(database: Kysely<CloudDatabase>, address: string, apply = false) {
  const email = v.parse(v.pipe(v.string(), v.trim(), v.toLowerCase(), v.email()), address)
  return database
    .transaction()
    .setIsolationLevel('serializable')
    .execute(async (tx) => {
      const users = await tx
        .selectFrom('user')
        .select('id')
        .where((eb) => eb(eb.fn('lower', [eb.ref('email')]), '=', email))
        .execute()
      if (users.length > 1) throw new Error('Ambiguous guest identity')
      const id = users[0]?.id
      const grants = id
        ? await tx
            .selectFrom('documentGrant')
            .select(['id', 'documentId'])
            .where('revokedAt', 'is', null)
            .where('userId', '=', id)
            .orderBy('documentId')
            .execute()
        : []
      const memberships = id
        ? await tx
            .selectFrom('workspaceMember')
            .select('workspaceId')
            .where('userId', '=', id)
            .orderBy('workspaceId')
            .execute()
        : []
      const documents = await tx
        .selectFrom('documentInvitation')
        .select(['id', 'documentId'])
        .where('acceptedAt', 'is', null)
        .where('revokedAt', 'is', null)
        .where('emailNormalized', '=', email)
        .orderBy('documentId')
        .execute()
      const workspaces = await tx
        .selectFrom('workspaceInvitation')
        .select(['id', 'workspaceId'])
        .where('acceptedAt', 'is', null)
        .where('revokedAt', 'is', null)
        .where('emailNormalized', '=', email)
        .orderBy('workspaceId')
        .execute()
      if (apply) {
        const now = new Date()
        if (documents.length)
          await tx
            .updateTable('documentInvitation')
            .set({ revokedAt: now })
            .where(
              'id',
              'in',
              documents.map((r) => r.id)
            )
            .execute()
        if (workspaces.length)
          await tx
            .updateTable('workspaceInvitation')
            .set({ revokedAt: now })
            .where(
              'id',
              'in',
              workspaces.map((r) => r.id)
            )
            .execute()
        if (grants.length) {
          await tx
            .updateTable('documentGrant')
            .set({ revokedAt: now, updatedAt: now })
            .where(
              'id',
              'in',
              grants.map((r) => r.id)
            )
            .execute()
          await tx
            .updateTable('document')
            .set({ collaborationEpoch: (eb) => eb('collaborationEpoch', '+', 1) })
            .where(
              'id',
              'in',
              grants.map((r) => r.documentId)
            )
            .execute()
        }
      }
      return {
        applied: apply,
        grants: grants.map((r) => r.documentId),
        documentInvitations: documents.map((r) => r.documentId),
        workspaceInvitations: workspaces.map((r) => r.workspaceId),
        retainedMemberships: memberships.map((r) => r.workspaceId)
      }
    })
}
