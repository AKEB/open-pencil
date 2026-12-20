import { isBannedNow, type CloudDatabase } from '#cloud/server/db'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

/** An account ID as the user table keys it; other IDs in `createdBy` name no account. */
const accountIdSchema = v.pipe(v.string(), v.uuid())

/**
 * Whether any of these people is banned, for a ban that has not run out. A link stops working
 * while whoever made it, or made its document, is banned, so what a banned person put up is no
 * longer public. The IDs are matched as the user table keys them, so the lookup uses its index.
 */
export async function anyBanned(
  database: Kysely<CloudDatabase>,
  userIds: string[]
): Promise<boolean> {
  const accounts = userIds.filter((id) => v.is(accountIdSchema, id))
  if (accounts.length === 0) return false
  const banned = await database
    .selectFrom('user')
    .select('id')
    .where('id', 'in', accounts)
    .where(isBannedNow)
    .executeTakeFirst()
  return banned !== undefined
}
