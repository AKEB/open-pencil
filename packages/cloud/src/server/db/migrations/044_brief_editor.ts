import type { Kysely } from 'kysely'
export async function up(db: Kysely<unknown>) {
  await db.schema
    .alterTable('document_grant')
    .addColumn('brief_editor', 'boolean', (c) => c.notNull().defaultTo(false))
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.alterTable('document_grant').dropColumn('brief_editor').execute()
}
