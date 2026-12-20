import type { Kysely } from 'kysely'

import { now, required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('layer_touch')
    .addColumn('document_id', 'uuid', (c) =>
      c.notNull().references('document.id').onDelete('cascade')
    )
    .addColumn('epoch', 'integer', required)
    .addColumn('layer_id', 'text', required)
    .addColumn('actor', 'text', required)
    .addColumn('created_at', 'timestamptz', now)
    .addPrimaryKeyConstraint('layer_touch_pkey', ['document_id', 'layer_id'])
    .execute()
  await db.schema
    .createIndex('layer_touch_document_id_created_at_idx')
    .on('layer_touch')
    .columns(['document_id', 'created_at'])
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('layer_touch').execute()
}
