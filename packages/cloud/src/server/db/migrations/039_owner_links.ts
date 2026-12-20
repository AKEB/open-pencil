import type { Kysely } from 'kysely'

import { required } from './schema'

export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('owner_links')
    .addColumn('user_id', 'text', (c) => c.primaryKey())
    .addColumn('revision', 'uuid', required)
    .addColumn('mode', 'text', required)
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('owner_links').execute()
}
