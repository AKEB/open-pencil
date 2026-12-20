import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .alterTable('workspace')
    .addColumn('inspector_audience', 'text', (c) => c.notNull().defaultTo('all'))
    .execute()
  await db.schema
    .createTable('inspector_usage')
    .addColumn('workspace_id', 'uuid', (c) =>
      c.notNull().references('workspace.id').onDelete('cascade')
    )
    .addColumn('revision', 'uuid', required)
    .addColumn('action', 'text', required)
    .addColumn('total', 'integer', required)
    .addPrimaryKeyConstraint('inspector_usage_pkey', ['workspace_id', 'revision', 'action'])
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('inspector_usage').execute()
  await db.schema.alterTable('workspace').dropColumn('inspector_audience').execute()
}
