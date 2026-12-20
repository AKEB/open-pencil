import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('studio_team')
    .addColumn('workspace_id', 'uuid', (c) =>
      c.primaryKey().references('workspace.id').onDelete('cascade')
    )
    .addColumn('parent_id', 'uuid', (c) => c.references('workspace.id').onDelete('restrict'))
    .addColumn('mode', 'text', required)
    .addColumn('revision', 'uuid', required)
    .execute()
  await db.schema
    .createIndex('studio_team_parent_id_idx')
    .on('studio_team')
    .column('parent_id')
    .execute()
  await db.schema
    .createTable('studio_folder')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('workspace_id', 'uuid', (c) =>
      c.notNull().references('workspace.id').onDelete('cascade')
    )
    .addColumn('parent_id', 'uuid', (c) => c.references('studio_folder.id').onDelete('cascade'))
    .addColumn('name', 'text', required)
    .execute()
  await db.schema
    .createIndex('studio_folder_workspace_id_idx')
    .on('studio_folder')
    .column('workspace_id')
    .execute()
  await db.schema
    .createTable('studio_item')
    .addColumn('document_id', 'uuid', (c) =>
      c.primaryKey().references('document.id').onDelete('cascade')
    )
    .addColumn('folder_id', 'uuid', (c) =>
      c.notNull().references('studio_folder.id').onDelete('cascade')
    )
    .execute()
}
export async function down(db: Kysely<unknown>) {
  for (const name of ['studio_item', 'studio_folder', 'studio_team'])
    await db.schema.dropTable(name).execute()
}
