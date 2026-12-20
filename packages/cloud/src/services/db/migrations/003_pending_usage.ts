import type { Kysely } from 'kysely'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .alterTable('services_usage')
    .addColumn('pending', 'boolean', (c) => c.notNull().defaultTo(false))
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.alterTable('services_usage').dropColumn('pending').execute()
}
