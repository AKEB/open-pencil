import type { Kysely } from 'kysely'

import { required, now } from './schema'
export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('document_brief')
    .addColumn('sequence', 'serial', (c) => c.primaryKey())
    .addColumn('id', 'uuid', (c) => c.notNull().unique())
    .addColumn('document_id', 'uuid', (c) =>
      c.notNull().references('document.id').onDelete('cascade')
    )
    .addColumn('layer', 'text', required)
    .addColumn('design', 'uuid', required)
    .addColumn('text', 'text', required)
    .addColumn('author', 'text', required)
    .addColumn('created_at', 'timestamptz', now)
    .execute()
  await db.schema
    .createIndex('document_brief_document_id_layer_sequence_idx')
    .on('document_brief')
    .columns(['document_id', 'layer', 'sequence'])
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('document_brief').execute()
}
