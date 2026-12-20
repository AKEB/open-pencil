import { createServicesDatabase } from '#cloud/services'
import { reconcileUsage } from '#cloud/services/reconcile'
import { PostgresDialect } from 'kysely'
import { Pool } from 'pg'
const { connection, line } = await Bun.stdin.json()
const db = createServicesDatabase(new PostgresDialect({ pool: new Pool(connection) }))
try {
  process.stdout.write((await reconcileUsage(db, line, true)).status)
} finally {
  await db.destroy()
}
