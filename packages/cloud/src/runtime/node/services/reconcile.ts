import { readFile } from 'node:fs/promises'

import { createServicesDatabase, parseServicesTOML } from '#cloud/services'
import { reconcileUsage } from '#cloud/services/reconcile'
import { PostgresDialect } from 'kysely'
import { Pool } from 'pg'
const [file, flag, ...extra] = process.argv.slice(2)
const configFile = process.env.OPENPENCIL_SERVICES_CONFIG
if (!configFile || !file || (flag && flag !== '--apply') || extra.length)
  throw new Error('Set OPENPENCIL_SERVICES_CONFIG and provide a receipt.json [--apply]')
const config = parseServicesTOML(await readFile(configFile, 'utf8'), process.env)
const db = createServicesDatabase(
  new PostgresDialect({ pool: new Pool({ connectionString: config.databaseURL }) })
)
try {
  const input: unknown = JSON.parse(await readFile(file, 'utf8'))
  console.log(JSON.stringify(await reconcileUsage(db, input, flag === '--apply')))
} finally {
  await db.destroy()
}
