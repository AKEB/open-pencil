import type { TimestampColumn } from '#cloud/server/db/tables'
import type { Generated, Insertable, Selectable } from 'kysely'

export interface ServicesUsageTable {
  id: string
  workspaceId: string
  /** The account whose credits the request spent; null on rows from before accounts did. */
  accountId: string | null
  userId: string
  modelId: string
  inputTokens: number
  outputTokens: number
  credits: number
  inputLimit: number | null
  outputLimit: number | null
  quotedInput: number | null
  quotedOutput: number | null
  receipt: string | null
  reconciledAt: Date | null
  pending: Generated<boolean>
  createdAt: TimestampColumn
}

export interface ServicesDatabase {
  servicesBudgetLease: { accountId: string; requestId: string; expiresAt: TimestampColumn }
  servicesUsage: ServicesUsageTable
}

export type ServicesUsage = Selectable<ServicesUsageTable>
export type NewServicesUsage = Insertable<ServicesUsageTable>
