import { expect, test } from 'bun:test'

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { until } from '@vueuse/core'

import {
  permissionQueue,
  rejectCurrentPermission,
  respondToPermission
} from '@/app/ai/agents/acp/permission'
import { diagnostics } from '@/app/diagnostics'
import {
  buildACPMCPServers,
  buildPiMCPServers,
  createMCPConnectionDraft,
  mcpAccessRevision,
  mcpConnectionSettingsSnapshot,
  onAccessChange,
  removeMCPConnection,
  replaceMCPConnectionSettings,
  requireCurrentAccess,
  saveMCPConnectionDraft,
  setMCPConnectionCredential
} from '@/app/integrations/mcp'

import { fakeAgents, send, transport } from '#tests/helpers/ai/acp-transport'

test('a reviewer reads a ticket, cancels one write and authorizes one. Disconnecting stops the open client and invalidates pending work', async () => {
  const original = mcpConnectionSettingsSnapshot()
  const token = crypto.randomUUID()
  const writes: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      if (req.headers.get('Authorization') !== 'Bearer ' + token)
        return new Response(null, { status: 403 })
      if (req.method !== 'POST') return new Response(null, { status: 405 })
      const { id, method, params } = await req.json()
      const reply = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result })
      if (method === 'initialize')
        return reply({
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'Tasks', version: '1' }
        })
      if (method === 'notifications/initialized') return new Response(null, { status: 202 })
      if (method === 'tools/call' && params.arguments.issue === 'DES-1') {
        if (params.name === 'comment') writes.push(params.arguments.text)
        return reply({ content: [{ type: 'text', text: 'New colors' }] })
      }
      return new Response(null, { status: 404 })
    }
  })
  const client = new Client({ name: 'Design review', version: '1.0.0' })
  replaceMCPConnectionSettings({ version: 1, connections: [] })
  const record = saveMCPConnectionDraft({
    ...createMCPConnectionDraft(),
    name: 'Tasks',
    url: String(server.url) + 'mcp',
    enabled: true,
    authenticationType: 'bearer'
  })
  try {
    await setMCPConnectionCredential(record.id, token)
    const revision = mcpAccessRevision.value
    const options = { authorizationToken: null }
    const target = (await buildACPMCPServers(options)).find((t) => t.name === 'Tasks')
    if (!target || !('type' in target) || target.type !== 'http') throw new Error('Missing tracker')
    await client.connect(
      new StreamableHTTPClientTransport(new URL(target.url), {
        requestInit: { headers: Object.fromEntries(target.headers.map((h) => [h.name, h.value])) }
      })
    )
    const read = () => client.callTool({ name: 'read', arguments: { issue: 'DES-1' } })
    expect((await read()).content).toEqual([{ type: 'text', text: 'New colors' }])
    let stopped: Promise<void> | undefined
    const remove = onAccessChange(revision, () => {
      stopped = client.close()
    })
    try {
      for (const allow of [false, true]) {
        const agent = fakeAgents({ asksPermission: true })
        const { transport: chat } = transport(agent)
        try {
          const reply = send(chat, 'Post comment on DES-1')
          await until(permissionQueue).toMatch((q) => q.length === 1, {
            timeout: 5000,
            throwOnTimeout: true
          })
          expect(writes).toEqual([])
          if (allow) respondToPermission('allow')
          else rejectCurrentPermission()
          await reply
          const decision = await agent.permissionAnswer
          if (decision === 'allow')
            await client.callTool({
              name: 'comment',
              arguments: { issue: 'DES-1', text: 'Approved' }
            })
          expect(decision).toBe(allow ? 'allow' : 'cancelled')
        } finally {
          await chat.destroy()
        }
      }
      expect(writes).toEqual(['Approved'])
      const loading = buildACPMCPServers(options)
      saveMCPConnectionDraft({ ...createMCPConnectionDraft(record), enabled: false })
      await expect(loading).rejects.toThrow('MCP permissions changed')
      expect(stopped).toBeDefined()
      await stopped
      await expect(read()).rejects.toThrow()
      expect(await buildPiMCPServers(options)).not.toHaveProperty('Tasks')
      expect((await buildACPMCPServers(options)).map((x) => x.name)).not.toContain('Tasks')
      saveMCPConnectionDraft({ ...createMCPConnectionDraft(record), enabled: true })
      expect(() => requireCurrentAccess(revision)).toThrow()
      expect(
        JSON.stringify([mcpConnectionSettingsSnapshot(), await diagnostics.list()])
      ).not.toContain(token)
    } finally {
      remove()
    }
  } finally {
    await client.close()
    server.stop(true)
    await removeMCPConnection(record.id)
    replaceMCPConnectionSettings(original)
  }
})
