import { cloudInvitationURL } from '#cloud/contract'
import type {
  CreateWorkspaceInvitationInput,
  CreatedWorkspaceInvitation,
  InvitationPreview,
  WorkspaceInvitation,
  WorkspaceMembers,
  WorkspaceRole,
  WorkspaceSummary
} from '#cloud/contract'
import type { CloudActor } from '#cloud/server/auth'
import { workspaceRoleCan, type AccessRequest } from '#cloud/server/auth/access-control'
import { userIdText, type CloudDatabase } from '#cloud/server/db'
import type { TransactionalEmailService } from '#cloud/server/email/types'
import {
  INVITATION_LIFETIME_MS,
  INVITATION_SECRET_BYTES,
  spendInvitationBudget
} from '#cloud/server/invitations'
import {
  invitationMatchesActor,
  invitationTokenIsActive,
  recipientHint
} from '#cloud/server/sharing/continuation'
import { dateString } from '#cloud/server/sharing/contracts'
import { hashCapability } from '#cloud/server/sharing/crypto'
import { noWebhooks, type WebhookRecorder } from '#cloud/server/webhooks/record'
import { findWorkspace, type WorkspaceDatabase } from '#cloud/server/workspaces/repository'
import { compact, uniq } from 'es-toolkit'
import type { Kysely, Transaction } from 'kysely'

import { randomHex } from '@open-pencil/std/random'

import {
  WorkspaceAlreadyMemberError,
  WorkspaceForbiddenError,
  WorkspaceInvitationInvalidError,
  WorkspaceLastAdminError,
  WorkspaceNotEmptyError,
  WorkspaceNotFoundError
} from './errors'
import { handOverOwnership } from './ownership'
import {
  recordInvited,
  recordMemberAdded,
  recordMemberRemoved,
  recordRoleChanged
} from './webhooks'
export type WorkspaceMemberServiceOptions = {
  email?: TransactionalEmailService
  publicURL: string
  /**
   * Told, after a change commits, the accounts whose seats it may have changed: the owner of the
   * workspace, and the one before when ownership passed on. Seats are the people who can edit
   * across the workspaces an account owns, which billing may charge for.
   */
  onSeatsChanged?: (accountIds: readonly string[]) => void
  /** Tells the workspace's webhooks who joined, left, changed role, or was invited. */
  webhooks?: WebhookRecorder
}

function invitationContract(row: {
  id: string
  emailNormalized: string
  role: WorkspaceRole
  invitedBy: string
  inviterName: string | null
  invitedAt: Date | string
  expiresAt: Date | string
}): WorkspaceInvitation {
  return {
    id: row.id,
    email: row.emailNormalized,
    role: row.role,
    invitedBy: { id: row.invitedBy, name: row.inviterName },
    invitedAt: dateString(row.invitedAt) ?? '',
    expiresAt: dateString(row.expiresAt) ?? ''
  }
}

async function adminCount(database: WorkspaceDatabase, workspaceId: string): Promise<number> {
  const rows = await database
    .selectFrom('workspaceMember')
    .select('userId')
    .where('workspaceId', '=', workspaceId)
    .where('role', '=', 'admin')
    .forUpdate()
    .execute()
  return rows.length
}

/** A member's row, locked until the transaction ends so roles change one at a time. */
async function lockedMember(
  database: WorkspaceDatabase,
  workspaceId: string,
  memberId: string
): Promise<{ role: WorkspaceRole }> {
  const member = await database
    .selectFrom('workspaceMember')
    .select('role')
    .where('workspaceId', '=', workspaceId)
    .where('userId', '=', memberId)
    .forUpdate()
    .executeTakeFirst()
  if (!member) throw new WorkspaceNotFoundError()
  return member
}

/**
 * Who belongs to a workspace and who is invited to it. Administrators invite, change roles, and
 * remove people; anyone may leave. A workspace with members always keeps an administrator.
 */
export function createWorkspaceMemberService(
  database: Kysely<CloudDatabase>,
  options: WorkspaceMemberServiceOptions
) {
  async function audit(
    tx: Transaction<CloudDatabase>,
    actorUserId: string,
    subjectId: string,
    action: string,
    metadata: Record<string, unknown>
  ) {
    await tx
      .insertInto('adminAuditEvent')
      .values({
        id: crypto.randomUUID(),
        actorUserId,
        subjectId,
        action,
        subjectType: 'user',
        metadata
      })
      .execute()
  }
  const webhooks = options.webhooks ?? noWebhooks

  /** The workspace's owner as `database` sees it, inside the change's transaction. */
  async function ownerIn(database: WorkspaceDatabase, workspaceId: string): Promise<string | null> {
    const workspace = await database
      .selectFrom('workspace')
      .select('ownerId')
      .where('id', '=', workspaceId)
      .executeTakeFirst()
    return workspace?.ownerId ?? null
  }

  /**
   * Reports the owners whose seats a committed change touched, read inside its transaction, so
   * nothing after the commit can fail or see a later change.
   */
  function seatsChanged(owners: readonly (string | null)[]): void {
    const accountIds = uniq(compact(owners))
    if (accountIds.length > 0) options.onSeatsChanged?.(accountIds)
  }

  async function membership(userId: string, workspaceId: string): Promise<WorkspaceSummary> {
    const workspace = await findWorkspace(database, userId, workspaceId)
    if (!workspace) throw new WorkspaceNotFoundError()
    return workspace
  }

  async function requireAccess(
    userId: string,
    workspaceId: string,
    request: AccessRequest
  ): Promise<WorkspaceSummary> {
    const workspace = await membership(userId, workspaceId)
    if (!workspaceRoleCan(workspace.role, request)) throw new WorkspaceForbiddenError()
    return workspace
  }

  /** A workspace's members with their accounts; user ids are text in membership rows. */
  function memberUsers(workspaceId: string) {
    return database
      .selectFrom('workspaceMember')
      .innerJoin('user', (join) => join.onRef(userIdText, '=', 'workspaceMember.userId'))
      .where('workspaceMember.workspaceId', '=', workspaceId)
  }

  function acceptanceURL(invitationId: string, token: string): string {
    return cloudInvitationURL(options.publicURL, invitationId, token)
  }

  /** Invites someone by email; a newer invitation to the same address replaces the older. */
  async function invite(
    userId: string,
    workspaceId: string,
    input: CreateWorkspaceInvitationInput
  ): Promise<CreatedWorkspaceInvitation> {
    const workspace = await requireAccess(userId, workspaceId, { workspace: ['invite'] })
    const existing = await memberUsers(workspaceId)
      .select('workspaceMember.userId')
      .where((expression) =>
        expression(expression.fn('lower', [expression.ref('user.email')]), '=', input.email)
      )
      .executeTakeFirst()
    if (existing) throw new WorkspaceAlreadyMemberError()
    const inviter = await database
      .selectFrom('user')
      .select(['name', 'locale'])
      .where('id', '=', userId)
      .executeTakeFirst()
    const id = crypto.randomUUID()
    const token = randomHex(INVITATION_SECRET_BYTES)
    const expiresAt = new Date(Date.now() + INVITATION_LIFETIME_MS)
    const url = acceptanceURL(id, token)
    const row = await database.transaction().execute(async (transaction) => {
      await spendInvitationBudget(transaction, { senderId: userId, email: input.email })
      await transaction
        .updateTable('workspaceInvitation')
        .set({ revokedAt: new Date() })
        .where('workspaceId', '=', workspaceId)
        .where('emailNormalized', '=', input.email)
        .where('acceptedAt', 'is', null)
        .where('revokedAt', 'is', null)
        .execute()
      const inserted = await transaction
        .insertInto('workspaceInvitation')
        .values({
          id,
          workspaceId,
          emailNormalized: input.email,
          role: input.role,
          tokenHash: hashCapability(token),
          invitedBy: userId,
          expiresAt,
          acceptedAt: null,
          revokedAt: null
        })
        .returning(['id', 'emailNormalized', 'role', 'invitedBy', 'invitedAt', 'expiresAt'])
        .executeTakeFirstOrThrow()
      await recordInvited(transaction, webhooks, {
        workspaceId,
        actorId: userId,
        id,
        email: input.email,
        role: input.role
      })
      await options.email?.enqueue(
        {
          idempotencyKey: `workspace-invitation/${id}`,
          kind: 'workspace-invitation',
          recipientEmail: input.email,
          // Someone without an account yet reads the inviter's language.
          fallbackLocale: inviter?.locale,
          payload: {
            inviterName: inviter?.name ?? null,
            workspaceName: workspace.name,
            role: input.role,
            expiresAt: expiresAt.toISOString(),
            acceptanceURL: url
          }
        },
        transaction
      )
      return inserted
    })
    return {
      invitation: invitationContract({ ...row, inviterName: inviter?.name ?? null }),
      acceptanceURL: url
    }
  }

  return {
    async rename(userId: string, workspaceId: string, name: string): Promise<WorkspaceSummary> {
      await requireAccess(userId, workspaceId, { workspace: ['update'] })
      await database
        .updateTable('workspace')
        .set({ name, updatedAt: new Date() })
        .where('id', '=', workspaceId)
        .execute()
      return membership(userId, workspaceId)
    },

    async list(userId: string, workspaceId: string): Promise<WorkspaceMembers> {
      const workspace = await membership(userId, workspaceId)
      const members = await memberUsers(workspaceId)
        .select([
          'workspaceMember.userId',
          'workspaceMember.role',
          'workspaceMember.createdAt',
          'user.name',
          'user.email',
          'user.image'
        ])
        .orderBy('workspaceMember.createdAt')
        .execute()
      const invitations = workspaceRoleCan(workspace.role, { workspace: ['invite'] })
        ? await database
            .selectFrom('workspaceInvitation')
            .leftJoin('user', (join) =>
              join.onRef(userIdText, '=', 'workspaceInvitation.invitedBy')
            )
            .select([
              'workspaceInvitation.id',
              'workspaceInvitation.emailNormalized',
              'workspaceInvitation.role',
              'workspaceInvitation.invitedAt',
              'workspaceInvitation.expiresAt',
              'workspaceInvitation.invitedBy',
              'user.name as inviterName'
            ])
            .where('workspaceInvitation.workspaceId', '=', workspaceId)
            .where('workspaceInvitation.acceptedAt', 'is', null)
            .where('workspaceInvitation.revokedAt', 'is', null)
            .where('workspaceInvitation.expiresAt', '>', new Date())
            .orderBy('workspaceInvitation.invitedAt')
            .execute()
        : []
      return {
        members: members.map((member) => ({
          userId: member.userId,
          name: member.name,
          email: member.email,
          image: member.image,
          role: member.role,
          joinedAt: dateString(member.createdAt) ?? ''
        })),
        invitations: invitations.map(invitationContract)
      }
    },

    invite,

    /** Sends a waiting invitation again with a new link; the old link stops working. */
    async resendInvitation(
      userId: string,
      workspaceId: string,
      invitationId: string
    ): Promise<CreatedWorkspaceInvitation> {
      await requireAccess(userId, workspaceId, { workspace: ['invite'] })
      const invitation = await database
        .selectFrom('workspaceInvitation')
        .select(['emailNormalized', 'role'])
        .where('id', '=', invitationId)
        .where('workspaceId', '=', workspaceId)
        .where('acceptedAt', 'is', null)
        .where('revokedAt', 'is', null)
        .executeTakeFirst()
      if (!invitation) throw new WorkspaceNotFoundError()
      return invite(userId, workspaceId, {
        email: invitation.emailNormalized,
        role: invitation.role
      })
    },

    async revokeInvitation(
      userId: string,
      workspaceId: string,
      invitationId: string
    ): Promise<void> {
      await requireAccess(userId, workspaceId, { workspace: ['invite'] })
      const result = await database
        .updateTable('workspaceInvitation')
        .set({ revokedAt: new Date() })
        .where('id', '=', invitationId)
        .where('workspaceId', '=', workspaceId)
        .where('acceptedAt', 'is', null)
        .where('revokedAt', 'is', null)
        .executeTakeFirst()
      if (Number(result.numUpdatedRows) === 0) throw new WorkspaceNotFoundError()
    },

    async transfer(
      userId: string,
      primary: string,
      memberId: string,
      additional: string[] = []
    ): Promise<void> {
      const scopes = [primary, ...additional].sort()
      if (new Set(scopes).size !== scopes.length) throw new WorkspaceForbiddenError()
      for (const workspaceId of scopes)
        await requireAccess(userId, workspaceId, { workspace: ['manage-members'] })
      if (!memberId || userId === memberId) throw new WorkspaceForbiddenError()
      await database.transaction().execute(async (transaction) => {
        const recipient = await transaction
          .selectFrom('user')
          .select(['id', 'banned', 'banExpires'])
          .where('id', '=', memberId)
          .executeTakeFirst()
        if (
          !recipient ||
          (recipient.banned &&
            (!recipient.banExpires || new Date(recipient.banExpires).getTime() > Date.now()))
        )
          throw new WorkspaceForbiddenError()
        for (const workspaceId of scopes) {
          const successor = await lockedMember(transaction, workspaceId, memberId)
          if (successor.role !== 'admin') throw new WorkspaceForbiddenError()
          await handOverOwnership(transaction, workspaceId, userId, memberId)
          await audit(transaction, userId, memberId, 'workspace.owner-transferred', {
            workspaceId,
            from: userId,
            to: memberId
          })
        }
      })
      seatsChanged([userId, memberId])
    },
    async updateRole(
      userId: string,
      workspaceId: string,
      memberId: string,
      role: WorkspaceRole
    ): Promise<void> {
      await requireAccess(userId, workspaceId, { workspace: ['manage-members'] })
      const owners = await database.transaction().execute(async (transaction) => {
        const member = await lockedMember(transaction, workspaceId, memberId)
        const before = await ownerIn(transaction, workspaceId)
        if (member.role === 'admin' && role !== 'admin') {
          if ((await adminCount(transaction, workspaceId)) <= 1) throw new WorkspaceLastAdminError()
        }
        await transaction
          .updateTable('workspaceMember')
          .set({ role })
          .where('workspaceId', '=', workspaceId)
          .where('userId', '=', memberId)
          .execute()
        await recordRoleChanged(transaction, webhooks, {
          workspaceId,
          actorId: userId,
          memberId,
          role,
          previousRole: member.role
        })
        if (role !== 'admin') await handOverOwnership(transaction, workspaceId, memberId)
        if (member.role !== role)
          await audit(transaction, userId, memberId, 'workspace.role-changed', {
            workspaceId,
            from: member.role,
            to: role
          })
        return [before, await ownerIn(transaction, workspaceId)]
      })
      seatsChanged(owners)
    },

    /** Deletes an empty workspace, with its members and invitations. */
    async delete(userId: string, workspaceId: string): Promise<void> {
      await requireAccess(userId, workspaceId, { workspace: ['delete'] })
      const owner = await database.transaction().execute(async (transaction) => {
        // Locked first, so a document created meanwhile waits and then finds no workspace.
        const workspace = await transaction
          .selectFrom('workspace')
          .select('ownerId')
          .where('id', '=', workspaceId)
          .forUpdate()
          .executeTakeFirstOrThrow()
        const documents = await transaction
          .selectFrom('document')
          .select(['deletedAt'])
          .where('workspaceId', '=', workspaceId)
          .execute()
        if (documents.some((document) => document.deletedAt === null)) {
          throw new WorkspaceNotEmptyError('documents')
        }
        const child = await transaction
          .selectFrom('studioTeam')
          .where('parentId', '=', workspaceId)
          .select('workspaceId')
          .executeTakeFirst()
        if (child) throw new WorkspaceNotEmptyError('documents')
        if (documents.length > 0) throw new WorkspaceNotEmptyError('pending-cleanup')
        await transaction.deleteFrom('workspace').where('id', '=', workspaceId).execute()
        return workspace.ownerId
      })
      seatsChanged([owner])
    },

    /**
     * Removes a member, or lets someone leave; the last administrator cannot go, and an owner who
     * goes leaves the workspace to the longest-standing other admin.
     */
    async remove(userId: string, workspaceId: string, memberId: string): Promise<void> {
      if (memberId === userId) await membership(userId, workspaceId)
      else await requireAccess(userId, workspaceId, { workspace: ['manage-members'] })
      const owners = await database.transaction().execute(async (transaction) => {
        const member = await lockedMember(transaction, workspaceId, memberId)
        const before = await ownerIn(transaction, workspaceId)
        if (member.role === 'admin' && (await adminCount(transaction, workspaceId)) <= 1) {
          throw new WorkspaceLastAdminError()
        }
        await transaction
          .deleteFrom('workspaceMember')
          .where('workspaceId', '=', workspaceId)
          .where('userId', '=', memberId)
          .execute()
        await recordMemberRemoved(transaction, webhooks, { workspaceId, actorId: userId, memberId })
        // Membership must not silently fall back to a direct invitation accepted before joining.
        const now = new Date()
        await transaction
          .updateTable('documentGrant')
          .set({ revokedAt: now, updatedAt: now })
          .where('userId', '=', memberId)
          .where('revokedAt', 'is', null)
          .where(
            'documentId',
            'in',
            transaction.selectFrom('document').select('id').where('workspaceId', '=', workspaceId)
          )
          .execute()
        await handOverOwnership(transaction, workspaceId, memberId)
        await audit(transaction, userId, memberId, 'workspace.member-removed', {
          workspaceId,
          role: member.role
        })
        return [before, await ownerIn(transaction, workspaceId)]
      })
      seatsChanged(owners)
    },

    /** What a workspace invitation link offers, or null when the id is not one. */
    async preview(invitationId: string, token: string): Promise<InvitationPreview | null> {
      const invitation = await database
        .selectFrom('workspaceInvitation')
        .innerJoin('workspace', 'workspace.id', 'workspaceInvitation.workspaceId')
        .select([
          'workspaceInvitation.emailNormalized',
          'workspaceInvitation.role',
          'workspaceInvitation.tokenHash',
          'workspaceInvitation.expiresAt',
          'workspaceInvitation.acceptedAt',
          'workspaceInvitation.revokedAt',
          'workspaceInvitation.invitedBy',
          'workspace.name as workspaceName'
        ])
        .where('workspaceInvitation.id', '=', invitationId)
        .executeTakeFirst()
      if (!invitation) return null
      if (!invitationTokenIsActive(invitation, token)) throw new WorkspaceInvitationInvalidError()
      const inviter = await database
        .selectFrom('user')
        .select('name')
        .where('id', '=', invitation.invitedBy)
        .executeTakeFirst()
      return {
        kind: 'workspace',
        workspaceName: invitation.workspaceName,
        role: invitation.role,
        inviterName: inviter?.name ?? 'An OpenPencil user',
        expiresAt: dateString(invitation.expiresAt) ?? '',
        recipientHint: recipientHint(invitation.emailNormalized)
      }
    },

    /**
     * Joins the workspace an invitation names, or returns null when the id is not a workspace
     * invitation. Someone already in it keeps the role they have.
     */
    async accept(
      actor: CloudActor,
      invitationId: string,
      token: string
    ): Promise<{ workspaceId: string; role: WorkspaceRole } | null> {
      const invitation = await database
        .selectFrom('workspaceInvitation')
        .select([
          'workspaceId',
          'emailNormalized',
          'role',
          'tokenHash',
          'expiresAt',
          'acceptedAt',
          'revokedAt'
        ])
        .where('id', '=', invitationId)
        .executeTakeFirst()
      if (!invitation) return null
      if (
        !invitationMatchesActor(actor, invitation.emailNormalized) ||
        !invitationTokenIsActive(invitation, token)
      ) {
        throw new WorkspaceInvitationInvalidError()
      }
      const joined = await database.transaction().execute(async (transaction) => {
        const inserted = await transaction
          .insertInto('workspaceMember')
          .values({
            workspaceId: invitation.workspaceId,
            userId: actor.userId,
            role: invitation.role
          })
          .onConflict((conflict) => conflict.columns(['workspaceId', 'userId']).doNothing())
          .executeTakeFirst()
        // Someone already in it keeps their role and has not joined again.
        if (inserted.numInsertedOrUpdatedRows !== 0n) {
          await recordMemberAdded(transaction, webhooks, {
            workspaceId: invitation.workspaceId,
            userId: actor.userId,
            name: actor.name,
            role: invitation.role
          })
        }
        await transaction
          .updateTable('workspaceInvitation')
          .set({ acceptedAt: new Date() })
          .where('id', '=', invitationId)
          .where('acceptedAt', 'is', null)
          .execute()
        const member = await transaction
          .selectFrom('workspaceMember')
          .select('role')
          .where('workspaceId', '=', invitation.workspaceId)
          .where('userId', '=', actor.userId)
          .executeTakeFirstOrThrow()
        const owner = await ownerIn(transaction, invitation.workspaceId)
        return { joined: { workspaceId: invitation.workspaceId, role: member.role }, owner }
      })
      seatsChanged([joined.owner])
      return joined.joined
    }
  }
}

export type WorkspaceMemberService = ReturnType<typeof createWorkspaceMemberService>
