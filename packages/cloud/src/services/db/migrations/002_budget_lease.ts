import type { Kysely } from 'kysely'

export async function up(database: Kysely<unknown>): Promise<void> {
  await database.schema
    .createTable('services_budget_lease')
    .addColumn('account_id', 'text', (c) => c.primaryKey())
    .addColumn('request_id', 'uuid', (c) => c.notNull())
    .addColumn('expires_at', 'timestamptz', (c) => c.notNull())
    .execute()
}
export async function down(database: Kysely<unknown>): Promise<void> {
  await database.schema.dropTable('services_budget_lease').ifExists().execute()
}
