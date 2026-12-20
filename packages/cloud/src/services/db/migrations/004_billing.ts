import type { Kysely } from 'kysely'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .alterTable('services_usage')
    .addColumn('quoted_input', 'integer')
    .addColumn('quoted_output', 'integer')
    .addColumn('receipt', 'text')
    .addColumn('reconciled_at', 'timestamptz')
    .execute()
  await db.schema
    .createIndex('services_usage_receipt_idx')
    .on('services_usage')
    .column('receipt')
    .unique()
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema
    .alterTable('services_usage')
    .dropColumn('quoted_input')
    .dropColumn('quoted_output')
    .dropColumn('receipt')
    .dropColumn('reconciled_at')
    .execute()
}
