import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('document_presentation')
    .addColumn('document_id', 'uuid', (c) =>
      c.primaryKey().references('document.id').onDelete('cascade')
    )
    .addColumn('token', 'uuid', (c) => c.notNull().unique())
    .addColumn('author', 'text', required)
    .addColumn('payload', 'text', required)
    .addColumn('expires', 'timestamptz', required)
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('document_presentation').execute()
}
