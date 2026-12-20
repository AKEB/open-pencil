import type { CloudDatabase } from '#cloud/server/db'
import { sql, type Kysely } from 'kysely'

import { proxyDomains } from './proxy-sso'

export function sessionPolicy(environment: Readonly<Record<string, string | undefined>>) {
  const value = environment.OPENPENCIL_SESSION_IDLE_SECONDS
  if (value !== undefined && (!/^\d+$/.test(value) || Number(value) < 60 || Number(value) > 604800))
    throw new Error('Invalid OPENPENCIL_SESSION_IDLE_SECONDS')
  const domains =
    environment.OPENPENCIL_PROXY_SSO === 'on'
      ? proxyDomains(environment.OPENPENCIL_PROXY_SSO_DOMAINS)
      : undefined
  return { ...(value && { idleSeconds: Number(value) }), ...(domains && { domains }) }
}

/** Apply stricter settings to existing browser and device sessions before admitting traffic.
 * A more generous setting never extends a previously issued session. */
export async function applySessionPolicy(
  database: Kysely<CloudDatabase>,
  policy: ReturnType<typeof sessionPolicy>
) {
  const { idleSeconds, domains } = policy
  if (!idleSeconds && !domains) return
  await database.transaction().execute(async (transaction) => {
    if (idleSeconds) {
      const deadline = sql<Date>`${sql.ref('updatedAt')} + ${idleSeconds} * interval '1 second'`
      await transaction
        .updateTable('session')
        .set({ expiresAt: deadline })
        .where('expiresAt', '>', deadline)
        .execute()
    }
    if (domains) {
      const excluded = transaction
        .selectFrom('account')
        .innerJoin('user', 'user.id', 'account.userId')
        .select('account.userId')
        .where('account.providerId', '=', 'mglabs-proxy')
        .where(sql<string>`lower(regexp_replace("user"."email", '^.*@', ''))`, 'not in', domains)
      await transaction.deleteFrom('session').where('userId', 'in', excluded).execute()
    }
  })
}
