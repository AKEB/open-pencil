import type { Kysely } from 'kysely'

import { now, required } from './schema'

// Follow normal revision retention. Keep a missing pointer distinct from a cleared baseline.
export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('document_baseline')
    .addColumn('document_id', 'uuid', (c) =>
      c.notNull().references('document.id').onDelete('cascade')
    )
    .addColumn('layer_id', 'text', required)
    .addColumn('token', 'uuid', required)
    .addColumn('version_id', 'uuid', (c) =>
      c.references('document_version.id').onDelete('set null')
    )
    .addColumn('created_by', 'text', required)
    .addColumn('created_at', 'timestamptz', now)
    .addPrimaryKeyConstraint('document_baseline_pkey', ['document_id', 'layer_id'])
    .execute()
  await db.schema
    .createIndex('document_baseline_version_id_idx')
    .on('document_baseline')
    .column('version_id')
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('document_baseline').execute()
}
