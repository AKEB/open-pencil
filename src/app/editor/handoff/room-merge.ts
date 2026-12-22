import { isEqual } from 'es-toolkit'

import { getNodeEditCapability, resolveEditorProfile } from '@open-pencil/core'
import { parseFigFile, stopFigReaderWorker } from '@open-pencil/core/io/formats/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/session'

import { layerKey, previousLayer } from './revision'

type Position = { parent: string; x: number; y: number }
type Entry = {
  key: string
  name: string
  id: string
  kind: string
  text: string | null
  position: Position
  width: number
  height: number
  children: string[]
}
type Change = {
  index: number
  key: string
  name: string
  field: 'position' | 'width' | 'height' | 'text'
  before: number | Position | string
  live: number | Position | string
  incoming: number | Position | string
  conflict: boolean
}
type Scene = Map<string, Entry>
type Preview = { graph: SceneGraph; version: number; root: string; scene: Scene; changes: Change[] }

function requireEntry<T>(value: T | undefined | null) {
  if (value == null) throw new Error('Missing layer')
  return value
}

function plainText(node: SceneNode) {
  if (
    node.type !== 'TEXT' ||
    node.styleRuns.length ||
    Object.keys(node.boundVariables).length ||
    node.text.length > 4000
  )
    return null
  return node.text
}
export function geometry(graph: SceneGraph, root: SceneNode): Scene {
  const scene: Scene = new Map()
  const pending = [root]
  while (pending.length) {
    const n = requireEntry(pending.pop())
    const key = layerKey(n)
    if (
      !key ||
      scene.has(key) ||
      scene.size >= 500 ||
      n.locked ||
      n.internalOnly ||
      !n.visible ||
      n.layoutMode !== 'NONE' ||
      n.type === 'INSTANCE' ||
      n.isMask ||
      !getNodeEditCapability(graph, n.id).editable
    )
      throw new Error('Ambiguous or protected subtree')
    const parent =
      n === root ? '' : layerKey(requireEntry(n.parentId ? graph.getNode(n.parentId) : null))
    const children = graph.getChildren(n.id)
    scene.set(key, {
      key,
      id: n.id,
      name: n.name,
      kind: n.type,
      text: plainText(n),
      position: { parent, x: n.x, y: n.y },
      width: n.width,
      height: n.height,
      children: children.map(layerKey)
    })
    for (const child of children) pending.push(child)
  }
  return scene
}

export async function geometryOfRevision(bytes: Uint8Array, live: SceneNode, signal: AbortSignal) {
  const graph = await parseFigFile(bytes.slice().buffer, { populate: 'all', signal })
  try {
    signal.throwIfAborted()
    return geometry(graph, previousLayer(graph, live))
  } finally {
    stopFigReaderWorker(graph)
  }
}

function canMove(scene: Scene, entry: Entry) {
  const parent = scene.get(entry.position.parent)
  return (
    !entry.children.length &&
    ['TEXT', 'RECTANGLE', 'ELLIPSE'].includes(entry.kind) &&
    parent?.kind === 'FRAME'
  )
}

function supported(value: number | Position | string, kind: string) {
  if (typeof value === 'string') return kind === 'TEXT'
  if (typeof value === 'number')
    return (
      Number.isFinite(value) &&
      value > 0 &&
      ['FRAME', 'COMPONENT', 'RECTANGLE', 'ELLIPSE'].includes(kind)
    )
  return Boolean(value.parent && Number.isFinite(value.x) && Number.isFinite(value.y))
}

function compareGeometry(base: Scene, scene: Scene, branch: Scene) {
  if (base.size !== scene.size || scene.size !== branch.size)
    throw new Error('Layers added or removed')
  const changes: Change[] = []
  let moved = 0
  for (const [key, b] of scene) {
    const a = requireEntry(base.get(key)),
      c = requireEntry(branch.get(key))
    if (a.kind !== b.kind || c.kind !== b.kind) throw new Error('Layer type changed')
    if (b.position.parent !== c.position.parent && !isEqual(a.position, c.position)) {
      moved++
      if (moved > 1 || !canMove(scene, b) || !canMove(branch, c) || !canMove(base, a))
        throw new Error('Unsafe move')
    }
    for (const field of ['width', 'height', 'position', 'text'] as const) {
      const before = a[field],
        live = b[field],
        incoming = c[field]
      if (before === null || live === null || incoming === null) continue
      if (isEqual(before, incoming) || isEqual(incoming, live)) continue
      if (!supported(incoming, b.kind)) continue
      changes.push({
        index: changes.length,
        key,
        name: b.name,
        field,
        before,
        live,
        incoming,
        conflict: !isEqual(live, before)
      })
    }
  }
  return changes
}
function editable(store: EditorStore, id: string) {
  const { state, graph } = store
  const rights = state.hostRestrictions
  if (
    rights.readOnly ||
    rights.layerEdits !== 'all' ||
    !resolveEditorProfile(state).edits ||
    graph.pageOf(id) !== state.currentPageId
  )
    throw new Error('Not editable')
  let node = graph.getNode(id)
  while (node) {
    if (node.locked || !node.visible || node.type === 'INSTANCE' || node.layoutMode !== 'NONE')
      throw new Error('Restricted parent')
    node = node.parentId ? graph.getNode(node.parentId) : undefined
  }
  return requireEntry(graph.getNode(id))
}

export function reviewRoom(store: EditorStore, id: string, base: Scene, branch: Scene): Preview {
  const scene = geometry(store.graph, editable(store, id))
  return {
    graph: store.graph,
    root: id,
    version: store.state.sceneVersion,
    scene,
    changes: compareGeometry(base, scene, branch)
  }
}

export type Decision = 'live' | 'incoming'
export function applyRoomReview(
  store: EditorStore,
  preview: Preview,
  choices: Record<number, Decision>
) {
  const { graph, version, scene, changes, root } = preview
  if (
    store.graph !== graph ||
    store.state.sceneVersion !== version ||
    !isEqual(geometry(graph, editable(store, root)), scene)
  )
    throw new Error('Stale review')
  if (changes.some((item) => !['live', 'incoming'].includes(choices[item.index])))
    throw new Error('Unresolved conflict')
  const selected = changes.filter((item) => choices[item.index] === 'incoming')
  if (!selected.length) return false
  store.recordEdit({ label: 'Merge layers from saved version' }, () => {
    for (const item of selected) {
      const layer = requireEntry(scene.get(item.key))
      const next = item.incoming
      if (typeof next === 'string')
        graph.updateNode(layer.id, { text: next, derivedTextGlyphs: null })
      else if (typeof next === 'number') graph.updateNode(layer.id, { [item.field]: next })
      else {
        if (next.parent !== layer.position.parent) {
          const destination = requireEntry(scene.get(next.parent))
          graph.insertChildAt(layer.id, destination.id, destination.children.length)
        }
        graph.updateNode(layer.id, { x: next.x, y: next.y })
      }
    }
  })
  store.requestRender()
  return true
}
