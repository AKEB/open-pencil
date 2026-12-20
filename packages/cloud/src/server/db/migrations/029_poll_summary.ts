import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('poll_summary')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('document_id', 'uuid', (c) =>
      c.notNull().references('document.id').onDelete('cascade')
    )
    .addColumn('question', 'text', required)
    .addColumn('choices', 'text', required)
    .addColumn('totals', 'text', required)
    .addColumn('ended_at', 'timestamptz', required)
    .execute()
  await db.schema
    .createIndex('poll_summary_document_id_ended_at_idx')
    .on('poll_summary')
    .columns(['document_id', 'ended_at'])
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('poll_summary').execute()
}
