import { expect, test } from 'bun:test'

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

import {
  buildACPMCPServers,
  saveMCPConnectionDraft,
  replaceMCPConnectionSettings,
  mcpConnectionSettingsSnapshot,
  createMCPConnectionDraft
} from '@/app/integrations/mcp'
import {
  availableConnection,
  parseCatalogue,
  receipt,
  draftFromEntry
} from '@/app/integrations/mcp/catalogue'

const sample = {
  name: 'Stock',
  url: 'https://inventory.example.org/mcp',
  auth: 'none',
  access: 'Read stock levels',
  revision: 'v1'
}
test('catalogue rejects secrets and ambiguous endpoints, requires new approval after any change in permissions', () => {
  for (const changes of [
    { token: 'sample' },
    { url: 'http://other.org/mcp' },
    { url: sample.url + '?key=x' },
    { url: 'https://user@site.example.org/' }
  ]) {
    expect(() => parseCatalogue(JSON.stringify([{ ...sample, ...changes }]))).toThrow()
  }
  expect(() => parseCatalogue(JSON.stringify([sample, sample]))).toThrow()
  const items = parseCatalogue(JSON.stringify([sample]))
  const c = {
    id: 'mcp-store' as const,
    name: sample.name,
    enabled: true,
    transport: { type: 'streamable-http' as const, url: sample.url },
    authentication: { type: 'none' as const }
  }
  expect(availableConnection(c, items)).toBe(false)
  const approved = { ...c, approval: receipt(items[0]) }
  expect(availableConnection(approved, items)).toBe(true)
  expect(availableConnection(approved, [])).toBe(false)
  expect(availableConnection(approved, [{ ...items[0], access: 'Write stock' }])).toBe(false)
  expect(availableConnection(approved, [{ ...items[0], revision: 'v2' }])).toBe(false)
})
test('an agent uses a listed inventory server after activation and loses it when the employee disconnects', async () => {
  const original = mcpConnectionSettingsSnapshot()
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      if (req.method !== 'POST') return new Response(null, { status: 405 })
      const { id, method, params } = await req.json()
      if (method === 'notifications/initialized') return new Response(null, { status: 202 })
      const reply = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result })
      if (method === 'initialize')
        return reply({
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'Stock', version: '1' }
        })
      if (method === 'tools/call' && params.name === 'inventory' && params.arguments.sku === 'A')
        return reply({ content: [{ type: 'text', text: '12 available' }] })
      return new Response(null, { status: 404 })
    }
  })
  const client = new Client({ name: 'Designer', version: '1.0.0' })
  try {
    replaceMCPConnectionSettings({ version: 1, connections: [] })
    const [item] = parseCatalogue(JSON.stringify([{ ...sample, url: String(server.url) + 'mcp' }]))
    const draft = draftFromEntry(item)
    expect(draft.enabled).toBe(false)
    const options = { authorizationToken: null }
    const record = saveMCPConnectionDraft({ ...draft, enabled: true })
    const target = (await buildACPMCPServers(options)).find((s) => s.name === 'Stock')
    if (!target || !('type' in target) || target.type !== 'http') throw new Error('Missing server')
    await client.connect(new StreamableHTTPClientTransport(new URL(target.url)))
    expect((await client.callTool({ name: 'inventory', arguments: { sku: 'A' } })).content).toEqual(
      [{ type: 'text', text: '12 available' }]
    )
    saveMCPConnectionDraft({ ...createMCPConnectionDraft(record), enabled: false })
    expect((await buildACPMCPServers(options)).some((s) => s.name === 'Stock')).toBe(false)
  } finally {
    await client.close()
    server.stop(true)
    replaceMCPConnectionSettings(original)
  }
})
