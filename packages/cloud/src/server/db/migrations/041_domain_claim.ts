import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('domain_claim')
    .addColumn('domain', 'text', (c) => c.primaryKey())
    .addColumn('workspace_id', 'uuid', (c) =>
      c.notNull().references('workspace.id').onDelete('cascade')
    )
    .addColumn('id', 'uuid', required)
    .addColumn('expires', 'timestamptz', required)
    .addColumn('reviewed', 'text')
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('domain_claim').execute()
}
