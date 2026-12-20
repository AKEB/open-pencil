import type { Kysely } from 'kysely'

import { now, required } from './schema'
export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('handoff_event')
    .addColumn('sequence', 'serial', (c) => c.primaryKey())
    .addColumn('id', 'uuid', (c) => c.notNull().unique())
    .addColumn('document_id', 'uuid', (c) =>
      c.notNull().references('document.id').onDelete('cascade')
    )
    .addColumn('workspace_id', 'uuid', (c) =>
      c.notNull().references('workspace.id').onDelete('cascade')
    )
    .addColumn('revision_id', 'uuid')
    .addColumn('actor', 'text', required)
    .addColumn('layer_id', 'text', required)
    .addColumn('created_at', 'timestamptz', now)
    .execute()
  await db.schema
    .createIndex('handoff_event_document_id_sequence_idx')
    .on('handoff_event')
    .columns(['document_id', 'sequence'])
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('handoff_event').execute()
}
