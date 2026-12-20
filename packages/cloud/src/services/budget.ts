import type { Kysely } from 'kysely'

import { MINUTE_MS } from '@open-pencil/std/timing'

import type { ServicesDatabase } from './db'

/** Reserve the remaining allowance for one generation until its actual cost is known.
 * Never hold a PostgreSQL connection while waiting for an upstream stream. A failed
 * worker's lease is replaceable after its upstream timeout plus a settlement margin.
 */
export async function reserveBudget(
  database: Kysely<ServicesDatabase>,
  accountId: string,
  now: Date,
  timeoutMs: number
) {
  const requestId = crypto.randomUUID()
  const expiresAt = new Date(now.getTime() + timeoutMs + MINUTE_MS)
  const row = await database
    .insertInto('servicesBudgetLease')
    .values({ accountId, requestId, expiresAt })
    .onConflict((conflict) =>
      conflict
        .column('accountId')
        .doUpdateSet({ requestId, expiresAt })
        .where('servicesBudgetLease.expiresAt', '<=', now)
    )
    .returning('requestId')
    .executeTakeFirst()
  if (!row) return null
  return async () => {
    await database
      .deleteFrom('servicesBudgetLease')
      .where('accountId', '=', accountId)
      .where('requestId', '=', requestId)
      .execute()
  }
}
