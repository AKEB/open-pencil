import type { SceneGraph } from '@open-pencil/scene-graph'

import { companyMappings, linkedCode, mappingTarget } from './mapping'

/** Test generated examples against every actual variant and override, including other pages. */
export function libraryImpact(graph: SceneGraph, page: string, before: string, after: string) {
  const previous = companyMappings(graph, page, before)
  const next = companyMappings(graph, page, after)
  const changes = new Map(next.map((change) => [change.id, change.value]))
  const original = new Map(previous.map((change) => [change.id, change.value]))
  const affected = []
  for (const node of graph.getAllNodes()) {
    if (!['COMPONENT', 'INSTANCE'].includes(node.type)) continue
    const data = mappingTarget(graph, node)
    if (!data) continue
    const { target, values } = data
    const prior = original.get(target.id),
      candidate = changes.get(target.id)
    if (!prior && !candidate) continue
    const render = (raw: string) => [linkedCode(raw, values, false), linkedCode(raw, values, true)]
    const output = candidate ? render(candidate) : []
    const reason = (() => {
      if (!candidate) return 'removed'
      if (output.some((code) => !code)) return 'invalid'
      if (!prior) return 'added'
      return render(prior).some((code, i) => code !== output[i]) ? 'changed' : null
    })()
    if (reason)
      affected.push({
        component: target.name,
        page: graph.pageOf(node.id),
        layer: node.name,
        id: node.id,
        reason
      })
  }
  return affected
}
