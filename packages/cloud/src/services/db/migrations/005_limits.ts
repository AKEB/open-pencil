import type { Kysely } from 'kysely'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .alterTable('services_usage')
    .addColumn('input_limit', 'integer')
    .addColumn('output_limit', 'integer')
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema
    .alterTable('services_usage')
    .dropColumn('input_limit')
    .dropColumn('output_limit')
    .execute()
}
