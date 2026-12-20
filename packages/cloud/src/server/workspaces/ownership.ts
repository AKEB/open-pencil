import type { CloudDatabase } from '#cloud/server/db'
import { lockStorageAllowance } from '#cloud/server/quota/storage'
import type { Transaction } from 'kysely'

import { WorkspaceForbiddenError } from './errors'

/**
 * Passes the workspace to the chosen administrator, or its longest-standing remaining admin when the owner stops being
 * an admin, so its limits come from someone still running it. The last-admin guard keeps one.
 */
export async function handOverOwnership(
  database: Transaction<CloudDatabase>,
  workspaceId: string,
  leavingUserId: string,
  chosen?: string
): Promise<void> {
  const workspace = await database
    .selectFrom('workspace')
    .select('ownerId')
    .where('id', '=', workspaceId)
    // Changing the owner changes no key, so a reservation's foreign-key check on this row is
    // never kept waiting behind it while the transfer waits for that reservation's lock.
    .forNoKeyUpdate()
    .executeTakeFirstOrThrow()
  if (workspace.ownerId !== leavingUserId) {
    if (chosen) throw new WorkspaceForbiddenError()
    return
  }
  const successor = await database
    .selectFrom('workspaceMember')
    .select('userId')
    .where('workspaceId', '=', workspaceId)
    .where('role', '=', 'admin')
    .where('userId', '!=', leavingUserId)
    .$if(!!chosen, (q) => q.where('userId', '=', chosen ?? ''))
    .orderBy('createdAt')
    .orderBy('userId')
    .executeTakeFirst()
  if (!successor) {
    if (chosen) throw new WorkspaceForbiddenError()
    return
  }
  // Reservations count this workspace under its owner's lock: hold both owners', in one order.
  for (const owner of [leavingUserId, successor.userId].toSorted()) {
    await lockStorageAllowance(database, owner)
  }
  await database
    .updateTable('workspace')
    .set({ ownerId: successor.userId, updatedAt: new Date() })
    .where('id', '=', workspaceId)
    .execute()
}
