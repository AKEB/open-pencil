import { bytesToHex } from '@noble/hashes/utils.js'
import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { snapshot } from './versions'

const requirementSchema = v.pipe(
  v.string(),
  v.maxLength(40000),
  v.parseJson(),
  v.strictObject({
    layer: v.string(),
    name: v.string(),
    text: v.pipe(v.string(), v.maxLength(4000)),
    issue: v.optional(v.pipe(v.string(), v.regex(/^[A-Z][A-Z0-9_]{0,20}-[1-9][0-9]{0,9}$/))),
    version: v.pipe(v.string(), v.uuid()),
    digest: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/))
  })
)
const prefix = 'specification:'
export function specifications(page: SceneNode) {
  return page.pluginData.flatMap((p) => {
    if (p.pluginId !== 'mglabs-handoff' || !p.key.startsWith(prefix)) return []
    const result = v.safeParse(requirementSchema, p.value)
    return result.success && p.key === prefix + result.output.layer ? [result.output] : []
  })
}
export async function specDigest(graph: SceneGraph, node: SceneNode) {
  const data = new TextEncoder().encode(JSON.stringify(snapshot(graph, node).layers))
  const hash = await crypto.subtle.digest('SHA-256', data)
  return bytesToHex(new Uint8Array(hash))
}
export async function acceptSpec(graph: SceneGraph, node: SceneNode, text: string, issue = '') {
  const page = graph.pageOf(node.id)
  if (!page || !text.trim()) throw new Error('Select a layer and enter requirements')
  const value = JSON.stringify({
    name: node.name,
    layer: node.id,
    version: crypto.randomUUID(),
    text: text.trim(),
    issue: issue.trim() || undefined,
    digest: await specDigest(graph, node)
  })
  v.parse(requirementSchema, value)
  return { id: graph.rootId, key: `specification:${node.id}` as const, value }
}

export function lines(text: string) {
  return text.split(/\r?\n/).map((line) => {
    if (line.startsWith('# ')) return { kind: 'heading', body: line.slice(2) }
    if (line.startsWith('- ')) return { kind: 'bullet', body: line.slice(2) }
    return { kind: 'text', body: line }
  })
}
