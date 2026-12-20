import type { Generated } from 'kysely'

import type { TimestampColumn } from './tables'
export interface AdminAuditEventTable {
  deliveryOrder: Generated<number | null>
  id: string
  actorUserId: string
  action: string
  subjectType: string
  subjectId: string
  metadata: unknown
  createdAt: TimestampColumn
}
