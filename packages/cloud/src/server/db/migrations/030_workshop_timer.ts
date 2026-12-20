import type { Kysely } from 'kysely'

import { required } from './schema'
export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('workshop_timer')
    .addColumn('document_id', 'uuid', (c) =>
      c.primaryKey().references('document.id').onDelete('cascade')
    )
    .addColumn('revision', 'uuid', required)
    .addColumn('deadline', 'timestamptz')
    .addColumn('paused_ms', 'integer', required)
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('workshop_timer').execute()
}
