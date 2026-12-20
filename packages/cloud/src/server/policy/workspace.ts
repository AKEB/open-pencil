import type { CloudDatabase } from '#cloud/server/db'
import type { Kysely, Transaction } from 'kysely'

import type { CloudPolicyContext } from './keys'

type WorkspacePolicyTarget = { workspaceId: string } | { documentId: string }

/** A policy context for a workspace, which names it. */
type WorkspacePolicyContext = CloudPolicyContext & { workspaceId: string }

/**
 * The policy context for a workspace, or for a document by its workspace: its owner's plan, which
 * every workspace they own takes, so creating more workspaces adds no allowance. Null when the
 * workspace or document is gone.
 */
export async function workspacePolicyContext(
  database: Kysely<CloudDatabase> | Transaction<CloudDatabase>,
  target: WorkspacePolicyTarget,
  context: Pick<CloudPolicyContext, 'actorId' | 'deploymentMode'>
): Promise<WorkspacePolicyContext | null> {
  const row =
    'documentId' in target
      ? await database
          .selectFrom('document')
          .innerJoin('workspace', 'workspace.id', 'document.workspaceId')
          .leftJoin('studioTeam as localRules', 'localRules.workspaceId', 'workspace.id')
          .leftJoin('studioTeam as parentRules', 'parentRules.workspaceId', 'localRules.parentId')
          .select(['localRules.mode as teamMode', 'parentRules.mode as orgMode'])
          .leftJoin('ownerLinks', 'ownerLinks.userId', 'workspace.ownerId')
          .select(['workspace.id as workspaceId', 'workspace.ownerId', 'ownerLinks.mode'])
          .where('document.id', '=', target.documentId)
          .executeTakeFirst()
      : await database
          .selectFrom('workspace')
          .leftJoin('studioTeam as localRules', 'localRules.workspaceId', 'workspace.id')
          .leftJoin('studioTeam as parentRules', 'parentRules.workspaceId', 'localRules.parentId')
          .select(['localRules.mode as teamMode', 'parentRules.mode as orgMode'])
          .leftJoin('ownerLinks', 'ownerLinks.userId', 'workspace.ownerId')
          .select(['id as workspaceId', 'ownerId', 'ownerLinks.mode'])
          .where('id', '=', target.workspaceId)
          .executeTakeFirst()
  if (!row) return null
  const policyContext: WorkspacePolicyContext = {
    targetingKey: row.ownerId,
    subjectType: 'user',
    workspaceId: row.workspaceId,
    deploymentMode: context.deploymentMode
  }
  const modes = new Set([row.mode, row.teamMode, row.orgMode])
  if (modes.has('disabled')) policyContext.linkRestriction = 'disabled'
  else if (modes.has('password')) policyContext.linkRestriction = 'password'
  if (context.actorId) policyContext.actorId = context.actorId
  if ('documentId' in target) policyContext.documentId = target.documentId
  return policyContext
}
