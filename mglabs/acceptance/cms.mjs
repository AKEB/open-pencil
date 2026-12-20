import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { join, resolve } from 'node:path'
// Node runs Payload in a separate process with a private SQLite database.
import { pathToFileURL } from 'node:url'

import { ordersCollection } from '../orders-collection.mjs'
const [dir, deps] = process.argv.slice(2)
const dependency = (name) =>
  pathToFileURL(resolve(deps, 'node_modules', name, 'dist/index.js')).href
const { getPayload, buildConfig, handleEndpoints } = await import(dependency('payload'))
const { sqliteAdapter } = await import(dependency('@payloadcms/db-sqlite'))
const config = await buildConfig({
  secret: randomUUID(),
  telemetry: false,
  typescript: { autoGenerate: false },
  db: sqliteAdapter({ client: { url: 'file:' + join(dir, 'cms.sqlite') } }),
  collections: [
    { slug: 'users', auth: { useAPIKey: true }, fields: [] },
    ordersCollection('pilot/published/r1', 1)
  ]
})
const payload = await getPayload({ config })
const account = await payload.create({
  collection: 'users',
  data: {
    email: 'orders@local.test',
    password: randomUUID(),
    enableAPIKey: true,
    apiKey: process.env.TEST_ORDER_KEY
  }
})
if (account.id !== 1) throw new Error('Unexpected fixture user')
await payload.create({
  collection: 'users',
  data: {
    email: 'other@local.test',
    password: randomUUID(),
    enableAPIKey: true,
    apiKey: process.env.TEST_SECOND_KEY
  }
})
const server = createServer(
  { key: readFileSync(join(dir, 'local.key')), cert: readFileSync(join(dir, 'local.crt')) },
  async (req, res) => {
    try {
      const parts = []
      for await (const part of req) parts.push(part)
      const request = new Request('https://127.0.0.1:' + server.address().port + req.url, {
        method: req.method,
        headers: req.headers,
        body: parts.length ? Buffer.concat(parts) : undefined
      })
      const result = await handleEndpoints({ config, request })
      res.writeHead(result.status, { 'Content-Type': 'application/json' })
      res.end(Buffer.from(await result.arrayBuffer()))
    } catch {
      res.writeHead(500)
      res.end()
    }
  }
)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
process.stdout.write('READY ' + server.address().port + '\n')
process.stdin.resume()
await once(process.stdin, 'end')
server.close()
await payload.destroy()
