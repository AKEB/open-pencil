import type { Kysely } from 'kysely'

import { required } from './schema'

// A document has at most one unfinished replacement. Readers only see committed presentations.
export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('presentation_upload')
    .addColumn('document_id', 'uuid', (c) =>
      c.primaryKey().references('document.id').onDelete('cascade')
    )
    .addColumn('author', 'text', required)
    .addColumn('upload_id', 'uuid', required)
    .addColumn('checksum', 'text', required)
    .addColumn('next_part', 'integer', required)
    .addColumn('payload', 'text', required)
    .addColumn('expires', 'timestamptz', required)
    .execute()
  await db.schema
    .createIndex('presentation_upload_expires_idx')
    .on('presentation_upload')
    .column('expires')
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('presentation_upload').execute()
}
