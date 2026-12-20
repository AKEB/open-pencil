import type { Kysely } from 'kysely'

import { required } from './schema'
export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('link_lock')
    .addColumn('id', 'text', (c) => c.primaryKey())
    .addColumn('document_id', 'uuid', (c) =>
      c.notNull().references('document.id').onDelete('cascade')
    )
    .addColumn('verifier', 'text', required)
    .addColumn('attempts', 'integer', required)
    .addColumn('window_start', 'timestamptz', required)
    .execute()
  await db.schema
    .createTable('link_pass')
    .addColumn('digest', 'text', (c) => c.primaryKey())
    .addColumn('lock_id', 'text', (c) => c.notNull().references('link_lock.id').onDelete('cascade'))
    .addColumn('expires', 'timestamptz', required)
    .execute()
  await db.schema
    .createIndex('link_pass_lock_idx')
    .on('link_pass')
    .columns(['lock_id', 'expires'])
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('link_pass').execute()
  await db.schema.dropTable('link_lock').execute()
}
