import type { SceneGraph } from '@open-pencil/scene-graph'
export function requireNode(graph: SceneGraph, id: string) {
  const node = graph.getNode(id)
  if (!node) throw new Error('Layer no longer available')
  return node
}
