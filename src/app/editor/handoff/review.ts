import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { baseline, compare, snapshot } from './versions'

/** Local annotations cannot attest a Cloud revision or the identity of an editor. */
export function reviewChanges(graph: SceneGraph, node: SceneNode, cloud: boolean) {
  if (cloud || !node.status) return undefined
  const saved = baseline(node)
  if (!saved) return undefined
  const count = compare(saved.layers, snapshot(graph, node).layers).length
  if (count) return { count, baselineAuthor: saved.author, version: saved.version }
  return undefined
}
