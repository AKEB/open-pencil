import type { SceneNode } from '@open-pencil/scene-graph'
export function field(node: SceneNode, key: string) {
  return node.pluginData.find((p) => p.pluginId === 'mglabs-handoff' && p.key === key)?.value
}
