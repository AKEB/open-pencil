import type { Kysely } from 'kysely'

export async function up(db: Kysely<unknown>) {
  await db.schema.alterTable('document_version').addColumn('published_by', 'text').execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.alterTable('document_version').dropColumn('published_by').execute()
}
