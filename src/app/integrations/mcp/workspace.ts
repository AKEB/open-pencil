import { compact } from 'es-toolkit'
import * as v from 'valibot'
import { shallowRef } from 'vue'

import { staticCatalogue } from './catalogue'
import type { MCPConnection } from './types'

const connectorSchema = v.strictObject({
  name: v.pipe(v.string(), v.regex(/^[A-Za-z][A-Za-z0-9_-]{1,39}$/)),
  url: v.pipe(v.string(), v.maxLength(256)),
  access: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1),
    v.maxLength(160),
    v.regex(/^[^\p{Cc}\p{Cf}]+$/u)
  )
})
export const teamOrigins = compact(
  String(import.meta.env.VITE_MGLABS_TEAM_MCP_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
)
export function readConnector(content: string, origins = teamOrigins) {
  const item = v.parse(
    v.pipe(v.string(), v.maxLength(500), v.parseJson(), connectorSchema),
    content
  )
  const url = new URL(item.url)
  if (
    staticCatalogue ||
    !origins.includes(url.origin) ||
    url.protocol !== 'https:' ||
    url.href !== url.origin + '/mcp' ||
    url.href !== item.url ||
    ['open-pencil', 'constructor', 'prototype'].includes(item.name.toLowerCase())
  )
    throw new Error('Connector not allowed')
  return item
}
type Item = { content: string; revision: string }
type Lease = { connection: MCPConnection; valid: () => Promise<boolean> }
const current = shallowRef<Lease>()
export function authorizedForSession() {
  return current.value?.connection
}
export async function recheckWorkspace() {
  const lease = current.value
  if (!lease) return
  let valid: boolean
  try {
    valid = await lease.valid()
  } catch {
    valid = false
  }
  if (current.value === lease && !valid) current.value = undefined
}
export async function allowWorkspace(
  item: Item,
  check: () => Promise<Item[]>,
  approve: (x: ReturnType<typeof readConnector>) => boolean
) {
  const entry = readConnector(item.content)
  if (!approve(entry)) return undefined
  const lease: Lease = {
    connection: {
      id: ('mcp-' + crypto.randomUUID()) as MCPConnection['id'],
      name: entry.name,
      transport: { type: 'streamable-http', url: entry.url },
      enabled: true,
      authentication: { type: 'none' }
    },
    valid: async () =>
      (await check()).some((m) => m.revision === item.revision && m.content === item.content)
  }
  const previous = current.value
  if (!(await lease.valid()) || current.value !== previous) throw new Error('Changed')
  current.value = lease
  return () => {
    if (current.value === lease) current.value = undefined
  }
}
