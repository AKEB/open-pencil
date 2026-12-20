import { resolveEditorProfile, type createEditor } from '@open-pencil/core'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { field } from './measure'
import { sceneFor } from './playback'
import { saveTimeline, seek, timeline, type MotionKey } from './timeline'

function allowed(n: SceneNode) {
  return n.visible && !n.locked && !n.internalOnly
}
type Editor = Pick<ReturnType<typeof createEditor>, 'graph' | 'state' | 'updateNodeWithUndo'>
export function clipLayers(graph: SceneGraph, id: string) {
  return graph.getChildren(id).filter(allowed)
}
export function clips(graph: SceneGraph, id: string) {
  return clipLayers(graph, id).flatMap((node) => {
    const keys = timeline(node)
    const stored = field(node, 'clip-start')
    if (!keys || !stored || !/^\d{1,5}$/.test(stored)) return []
    const start = Number(stored)
    const end = start + keys[keys.length - 1].ms
    return end > 30000 ? [] : [{ node, start, end, keys }]
  })
}
export function placeClip(
  editor: Editor,
  id: string,
  layer: string,
  start: number,
  keys: MotionKey[] | null
) {
  const { graph, state } = editor
  const root = graph.getNode(id)
  const node = graph.getNode(layer)
  if (
    !root ||
    !allowed(root) ||
    root.parentId !== state.currentPageId ||
    root.type !== 'FRAME' ||
    !resolveEditorProfile(state).edits ||
    !node ||
    node.parentId !== id ||
    !allowed(node)
  )
    throw new Error('Select an editable frame and child')
  if (!Number.isSafeInteger(start) || start < 0 || start + (keys?.at(-1)?.ms ?? 0) > 30000)
    throw new Error('Invalid clip range')
  const pluginData = saveTimeline(node, keys).filter(
    (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'clip-start'
  )
  if (keys) pluginData.push({ pluginId: 'mglabs-handoff', key: 'clip-start', value: String(start) })
  editor.updateNodeWithUndo(layer, { pluginData }, 'Edit animation clip')
}
export function composition(graph: SceneGraph, id: string) {
  const page = graph.pageOf(id)
  const tracks = clips(graph, id)
  if (!page || !tracks.length) throw new Error('No tracks')
  const scene = sceneFor(graph, page)
  const duration = tracks.reduce((end, clip) => Math.max(end, clip.end), 0)
  return {
    duration,
    page,
    seek(ms: number) {
      if (!Number.isFinite(ms)) throw new Error('Invalid time')
      for (const { node, start, keys } of tracks) {
        const k = seek(keys, ms - start)
        scene.updateNode(node.id, {
          x: node.x + (node.width * k.x) / 100,
          y: node.y + (node.height * k.y) / 100,
          opacity: node.opacity * k.opacity
        })
      }
      return scene
    }
  }
}
