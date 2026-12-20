import { compact } from 'es-toolkit'

import type { SceneGraph } from '@open-pencil/scene-graph'

/** Build an opt-in plain data preview. No linked assets, identifiers, comments or plugin state. */
export function captureScreen(graph: SceneGraph, page: string, selection: Iterable<string>) {
  const ids = [...selection]
  const root = graph.getNode(ids[0])
  if (ids.length !== 1 || !root || root.parentId !== page || root.type !== 'FRAME')
    throw new Error('Select one screen')
  const seen = new Set<string>()
  const external = /(?:https?:|www\.|mailto:|data:|file:|javascript:|\/\/)/i
  function visit(id: string, depth: number): unknown {
    const n = graph.getNode(id)
    if (
      !n ||
      n.locked ||
      !n.visible ||
      n.opacity === 0 ||
      n.internalOnly ||
      n.type === 'INSTANCE' ||
      n.type === 'COMPONENT' ||
      n.type === 'COMPONENT_SET'
    )
      return null
    if (depth > 10 || seen.has(id) || seen.size >= 80) throw new Error('Simplify the screen')
    seen.add(id)
    const label = (s: string) => (external.test(s) ? '' : s.slice(0, 160))
    return {
      type: n.type,
      name: label(n.name),
      text: n.type === 'TEXT' ? label(n.text) : undefined,
      bounds: [n.x, n.y, n.width, n.height].map(Math.round),
      children: compact(graph.getChildren(id).map((c) => visit(c.id, depth + 1)))
    }
  }
  const result = visit(root.id, 0)
  const json = JSON.stringify(result)
  if (!result || json.length > 12000) throw new Error('Screen unavailable')
  return json
}
export function reviewPlan(raw: string, validate: (json: string) => string) {
  if (!raw.trim() || raw.length > 32000) throw new Error('Invalid plan')
  return validate(raw)
}
