import type { Kysely } from 'kysely'
export async function up(db: Kysely<unknown>) {
  await db.schema.alterTable('document_presentation').addColumn('guest_id', 'text').execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.alterTable('document_presentation').dropColumn('guest_id').execute()
}
