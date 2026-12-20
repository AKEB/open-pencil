import { sql, type Kysely } from 'kysely'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .alterTable('admin_audit_event')
    .addColumn('delivery_order', 'integer', (c) => c.unique())
    .execute()
  await db.schema
    .createIndex('admin_audit_event_created_at_id_idx')
    .on('admin_audit_event')
    .columns(['created_at', 'id'])
    .where(sql<boolean>`delivery_order is null`)
    .execute()
  await db.schema
    .createTable('audit_delivery')
    .addColumn('id', 'integer', (c) => c.primaryKey())
    .addColumn('last_order', 'integer', (c) => c.notNull())
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('audit_delivery').execute()
  await db.schema.dropIndex('admin_audit_event_created_at_id_idx').execute()
  await db.schema.alterTable('admin_audit_event').dropColumn('delivery_order').execute()
}
