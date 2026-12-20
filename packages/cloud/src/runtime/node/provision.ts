import { readFile } from 'node:fs/promises'

import { createPostgresCloudDatabase } from '#cloud/runtime/postgres/database'
import { managedTeams, validateTeams } from '#cloud/server/auth/directory'
import * as v from 'valibot'

import { auditFeed } from './audit-feed'
import { loadNodeCloudServerConfig } from './config'
import { listen } from './listen'
import { proxyDomains } from './proxy-sso'
import { scimDirectory } from './scim'

async function start() {
  const [mode, keyFile, port, mapping, ...extra] = process.argv.slice(2)
  if (
    !keyFile ||
    !port ||
    !/^\d{2,5}$/.test(port) ||
    Number(port) < 1024 ||
    Number(port) > 65535 ||
    extra.length
  )
    throw new Error('Expected scim|audit keyFile port [mapping.json]')
  const config = await loadNodeCloudServerConfig(process.env)
  if (config.deployment !== 'self-hosted') throw new Error('Expected self-hosted server')
  const database = createPostgresCloudDatabase({ connectionString: config.databaseURL })
  const secret = () => readFile(keyFile, 'utf8')
  try {
    if (mode === 'audit' && !mapping)
      return await listen(auditFeed(database, secret), Number(port), '127.0.0.1')
    if (
      mode !== 'scim' ||
      !mapping ||
      process.env.OPENPENCIL_PROXY_SSO !== 'on' ||
      config.billingEndpoint
    )
      throw new Error('Expected proxy deployment without seat billing')
    const domains = proxyDomains(process.env.OPENPENCIL_PROXY_SSO_DOMAINS)
    if (!domains?.length) throw new Error('Missing domains')
    const rules = managedTeams(
      v.parse(v.pipe(v.string(), v.parseJson()), await readFile(mapping, 'utf8'))
    )
    await validateTeams(database, new Map(rules.map((r) => [r.value, r.workspaceId])))
    return await listen(scimDirectory(database, rules, domains, secret), Number(port), '127.0.0.1')
  } catch (error) {
    await database.destroy()
    throw error
  }
}
void start().catch(() => {
  console.error(
    'Cannot start operator service. Check deployment, credentials, port and workspace mapping.'
  )
  process.exitCode = 1
})
