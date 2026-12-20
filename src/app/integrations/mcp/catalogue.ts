import * as v from 'valibot'

import type { MCPConnection, MCPConnectionDraft } from './types'

const labelSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1),
  v.maxLength(80),
  v.regex(/^[^\p{Cc}]+$/u)
)
const entrySchema = v.strictObject({
  name: labelSchema,
  revision: v.pipe(v.string(), v.regex(/^[a-zA-Z0-9._-]{1,40}$/)),
  url: v.pipe(v.string(), v.maxLength(2048)),
  access: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300), v.regex(/^[^\p{Cc}]+$/u)),
  auth: v.picklist(['none', 'bearer'])
})
type Entry = v.InferOutput<typeof entrySchema>
export function parseCatalogue(raw: string) {
  const list = v.parse(
    v.pipe(v.string(), v.maxLength(64000), v.parseJson(), v.array(entrySchema), v.maxLength(50)),
    raw
  )
  const names = new Set(['open-pencil']),
    addresses = new Set<string>()
  for (const item of list) {
    const url = new URL(item.url)
    const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
    if (
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      url.href !== item.url ||
      names.has(item.name.toLowerCase()) ||
      addresses.has(item.url)
    )
      throw new Error('Invalid MCP catalogue')
    names.add(item.name.toLowerCase())
    addresses.add(item.url)
  }
  return list
}
const raw = import.meta.env.VITE_MGLABS_MCP_CATALOGUE
export const staticCatalogue = raw !== undefined
// A managed team deployment cannot fall back to an older personal entry after withdrawal.
export const workspaceCatalogue =
  !staticCatalogue && import.meta.env.VITE_MGLABS_TEAM_MCP_ORIGINS !== undefined
export const managedCatalogue = staticCatalogue || workspaceCatalogue
export const catalogue = (() => {
  try {
    return parseCatalogue(raw || '[]')
  } catch {
    return []
  }
})()
export function draftFromEntry(item: Entry): MCPConnectionDraft {
  return { name: item.name, id: null, enabled: false, url: item.url, authenticationType: item.auth }
}
export function matchingEntry(draft: MCPConnectionDraft, items = catalogue) {
  return items.find(
    (item) =>
      item.url === draft.url && item.auth === draft.authenticationType && item.name === draft.name
  )
}
export function receipt(item: Entry) {
  return JSON.stringify([item.name, item.url, item.auth, item.revision, item.access])
}
export function availableConnection(
  c: MCPConnection,
  items: Entry[] | undefined = managedCatalogue ? catalogue : undefined
) {
  if (!c.enabled) return false
  if (!items) return !c.approval
  const item = items.find(
    (i) => i.url === c.transport.url && i.auth === c.authentication.type && i.name === c.name
  )
  return !!item && c.approval === receipt(item)
}
