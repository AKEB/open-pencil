import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('team_template')
    .addColumn('workspace_id', 'uuid', (c) =>
      c.notNull().references('workspace.id').onDelete('cascade')
    )
    .addColumn('kind', 'text', required)
    .addColumn('name', 'text', required)
    .addColumn('revision', 'uuid', required)
    .addColumn('content', 'text', required)
    .addPrimaryKeyConstraint('team_template_pkey', ['workspace_id', 'kind', 'name'])
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('team_template').execute()
}
