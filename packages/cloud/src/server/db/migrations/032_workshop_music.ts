import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('workshop_music')
    .addColumn('document_id', 'uuid', (c) =>
      c.primaryKey().references('document.id').onDelete('cascade')
    )
    .addColumn('revision', 'uuid', required)
    .addColumn('track', 'text')
    .addColumn('position_ms', 'integer', required)
    .addColumn('started_at', 'timestamptz')
    .addColumn('expires', 'timestamptz', required)
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('workshop_music').execute()
}
