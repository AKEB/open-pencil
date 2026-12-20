import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createIndex('team_template_revision_key')
    .unique()
    .on('team_template')
    .columns(['workspace_id', 'revision'])
    .execute()
  await db.schema
    .createTable('inspector_install')
    .addColumn('workspace_id', 'uuid', required)
    .addColumn('user_id', 'text', required)
    .addColumn('revision', 'uuid', required)
    .addPrimaryKeyConstraint('inspector_install_pkey', ['workspace_id', 'user_id', 'revision'])
    .addForeignKeyConstraint(
      'inspector_install_member_fkey',
      ['workspace_id', 'user_id'],
      'workspace_member',
      ['workspace_id', 'user_id'],
      (c) => c.onDelete('cascade')
    )
    .addForeignKeyConstraint(
      'inspector_install_template_fkey',
      ['workspace_id', 'revision'],
      'team_template',
      ['workspace_id', 'revision'],
      (c) => c.onDelete('cascade')
    )
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('inspector_install').execute()
  await db.schema.dropIndex('team_template_revision_key').execute()
}
