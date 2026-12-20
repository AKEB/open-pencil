import { readFile, stat } from 'node:fs/promises'

import { createPostgresCloudDatabase } from '#cloud/runtime/postgres/database'
import { importDirectory } from '#cloud/server/auth/directory'
import * as v from 'valibot'

import { loadNodeCloudServerConfig } from './config'
import { proxyDomains } from './proxy-sso'

async function readDocument(path: string): Promise<unknown> {
  const info = await stat(path)
  if (!info.isFile() || info.size > 4194304) throw new Error('Expected a regular file up to 4 MiB')
  return v.parse(v.pipe(v.string(), v.parseJson()), await readFile(path, 'utf8'))
}
async function run() {
  const [mapping, source, flag, ...rest] = process.argv.slice(2)
  if (!mapping || !source || rest.length || (flag !== undefined && flag !== '--apply'))
    throw new Error('Expected mapping.json users.json [--apply]')
  const config = await loadNodeCloudServerConfig(process.env)
  if (
    config.deployment !== 'self-hosted' ||
    process.env.OPENPENCIL_PROXY_SSO !== 'on' ||
    config.billingEndpoint
  )
    throw new Error('Expected self-hosted proxy deployment without seat billing')
  const rules = await readDocument(mapping)
  const users = await readDocument(source)
  const database = createPostgresCloudDatabase({ connectionString: config.databaseURL })
  try {
    const result = await importDirectory(
      database,
      rules,
      users,
      flag === '--apply',
      proxyDomains(process.env.OPENPENCIL_PROXY_SSO_DOMAINS)
    )
    console.log(JSON.stringify(result))
  } finally {
    await database.destroy()
  }
}
try {
  await run()
} catch (error) {
  // Validation exceptions can contain complete identity records.
  console.error(
    'Directory import failed. Check deployment, mapping, SCIM file and account ownership.',
    error instanceof Error ? error.name : 'Error'
  )
  process.exitCode = 1
}
