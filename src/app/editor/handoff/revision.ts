import { parseFigFile, stopFigReaderWorker } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/session'

import { field } from './measure'
import { snapshot, png, type Version } from './versions'

export function layerKey(n: SceneNode) {
  return field(n, 'anchor') ?? n.id
}

/** Never match a replacement by name, sibling index or page. Reject ambiguous pasted anchors. */
export function previousLayer(scene: SceneGraph, live: SceneNode) {
  const key = layerKey(live)
  let match: SceneNode | undefined
  for (const n of scene.getAllNodes()) {
    if (layerKey(n) !== key) continue
    if (match) throw new Error('ambiguous')
    match = n
  }
  if (!match) throw new Error('absent')
  return match
}
export async function readRevision(
  bytes: Uint8Array,
  store: EditorStore,
  live: SceneNode,
  signal: AbortSignal,
  info: Pick<Version, 'author' | 'date' | 'version'>
) {
  const graph = await parseFigFile(bytes.slice().buffer, { populate: 'all', signal })
  try {
    signal.throwIfAborted()
    const node = previousLayer(graph, live)
    const page = graph.pageOf(node.id)
    const { layers } = snapshot(graph, node)
    const root = layers[0]
    if (!page || !root.width || !root.height) throw new Error('empty')
    const data = await store.renderExportImage(
      [node.id],
      Math.min(2, 1600 / Math.max(root.width, root.height)),
      'PNG',
      page,
      { useAbsoluteBounds: true, scene: graph }
    )
    if (!data) throw new Error('render')
    signal.throwIfAborted()
    return { ...info, layers, image: await png(data) }
  } finally {
    stopFigReaderWorker(graph)
  }
}
