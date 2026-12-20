import type { Kysely } from 'kysely'

import type { CloudDatabase } from './tables'

type Grant =
  | { action: 'session.proxy-issued'; subjectType: 'user' }
  | {
      action:
        | 'document.access-granted'
        | 'document.download-issued'
        | 'document.export-reported'
        | 'document.receipt-reported'
      subjectType: 'document'
    }

/** Keep server grants distinct from client reports. Neither proves a file was written to disk. */
export async function recordGrant(
  database: Kysely<CloudDatabase>,
  actorUserId: string,
  subjectId: string,
  grant: Grant
) {
  await database
    .insertInto('adminAuditEvent')
    .values({ id: crypto.randomUUID(), actorUserId, subjectId, ...grant, metadata: {} })
    .execute()
}
