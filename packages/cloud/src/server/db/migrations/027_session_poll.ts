import type { Kysely } from 'kysely'

import { required } from './schema'
export async function up(db: Kysely<unknown>) {
  await db.schema
    .createTable('session_poll')
    .addColumn('id', 'uuid', (c) => c.primaryKey())
    .addColumn('document_id', 'uuid', (c) =>
      c.notNull().unique().references('document.id').onDelete('cascade')
    )
    .addColumn('question', 'text', required)
    .addColumn('choices', 'text', required)
    .addColumn('quota', 'integer', required)
    .addColumn('expires', 'timestamptz', required)
    .execute()
  await db.schema
    .createTable('session_vote')
    .addColumn('poll_id', 'uuid', (c) =>
      c.notNull().references('session_poll.id').onDelete('cascade')
    )
    .addColumn('account', 'text', required)
    .addColumn('choice', 'integer', required)
    .addPrimaryKeyConstraint('session_vote_pkey', ['poll_id', 'account', 'choice'])
    .execute()
}
export async function down(db: Kysely<unknown>) {
  await db.schema.dropTable('session_vote').execute()
  await db.schema.dropTable('session_poll').execute()
}
