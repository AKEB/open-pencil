import { parseFigFile, stopFigReaderWorker } from '@open-pencil/core/io/formats/fig'
import type { SceneNode } from '@open-pencil/scene-graph'

import { layerKey, previousLayer } from './revision'
import { snapshot, compare } from './versions'

async function branch(bytes: Uint8Array, node: SceneNode, signal: AbortSignal) {
  signal.throwIfAborted()
  const graph = await parseFigFile(bytes.slice().buffer, { populate: 'all', signal })
  try {
    signal.throwIfAborted()
    const selected = previousLayer(graph, node)
    return snapshot(graph, selected).layers
  } finally {
    stopFigReaderWorker(graph)
  }
}
type Pin = { versionId: string | null; token: string } | null
type Source = {
  read: (layer: string) => Promise<Pin>
  open: (id: string, signal: AbortSignal) => Promise<{ bytes: Uint8Array }>
  currentFile: (revision: string, signal: AbortSignal) => Promise<Uint8Array>
}
// Compare two immutable server snapshots, never attributing the unsaved working
// tree to whoever saved the last revision. Release the first graph before parsing
// the next one; only the selected subtree is kept.
export async function savedLayerChanges(
  source: Source,
  node: SceneNode,
  revision: string,
  signal: AbortSignal
) {
  const key = layerKey(node)
  const pin = await source.read(key)
  if (!pin?.versionId) throw new Error('No retained baseline')
  signal.throwIfAborted()
  const before = await branch((await source.open(pin.versionId, signal)).bytes, node, signal)
  const after = await branch(await source.currentFile(revision, signal), node, signal)
  if ((await source.read(key))?.token !== pin.token) throw new Error('Baseline replaced')
  signal.throwIfAborted()
  const changed = new Map<string, string>()
  for (const delta of compare(before, after)) {
    const item = delta.after ?? delta.before
    if (item) changed.set(item.key, item.name)
  }
  return [...changed].map(([layerId, name]) => ({ layerId, name }))
}

export async function savedChanges(...args: Parameters<typeof savedLayerChanges>) {
  return (await savedLayerChanges(...args)).map((item) => item.name)
}
export function creditLayers(
  changes: Awaited<ReturnType<typeof savedLayerChanges>>,
  edits: { layerId: string; author: string; createdAt: string }[]
) {
  const actors = new Map(edits.map((item) => [item.layerId, item]))
  return changes.map((item) => ({ ...item, edit: actors.get(item.layerId) }))
}
