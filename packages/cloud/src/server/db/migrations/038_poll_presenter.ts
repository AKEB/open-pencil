import type { Kysely } from 'kysely'
export async function up(db: Kysely<unknown>) {
  await db.schema
    .alterTable('session_poll')
    .addColumn('presenter', 'text')
    .addColumn('control', 'uuid')
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.alterTable('session_poll').dropColumn('presenter').dropColumn('control').execute()
}
