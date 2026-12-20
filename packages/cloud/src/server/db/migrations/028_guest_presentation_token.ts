import type { Kysely } from 'kysely'

// Leave existing grants unbound. Administrators must approve the current token explicitly.
export async function up(db: Kysely<unknown>) {
  await db.schema.alterTable('document_presentation').addColumn('guest_token', 'uuid').execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.alterTable('document_presentation').dropColumn('guest_token').execute()
}
