import { shallowReactive } from 'vue'

import { getNodeEditCapability } from '@open-pencil/core'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/active-store'

type Offer = { id: string; local: string; current: string; label: string }
const written = new WeakMap<SceneNode, string>()
const offers = new WeakMap<SceneGraph, Map<string, Offer>>()

function inbox(graph: SceneGraph) {
  let items = offers.get(graph)
  if (!items) {
    items = shallowReactive(new Map<string, Offer>())
    offers.set(graph, items)
  }
  return items
}

function cellLabel(graph: SceneGraph, node: SceneNode) {
  if (node.type !== 'TEXT' || !/^Cell \d+$/.test(node.name) || !node.parentId) return null
  const row = graph.getNode(node.parentId)
  if (!row?.parentId || !/^Row \d+$/.test(row.name)) return null
  const table = graph.getNode(row.parentId)
  if (table?.type !== 'FRAME' || table.layoutMode !== 'VERTICAL') return null
  return [table.name, row.name, node.name].join(' / ')
}

// Yjs reports which value won. A remote replacement can also be sequential,
// so offer recovery to its author instead of guessing which change was newer.
export function trackCell(graph: SceneGraph, id: string, remote: boolean) {
  const node = graph.getNode(id)
  if (!node) return
  const label = cellLabel(graph, node)
  if (!label) return
  const items = inbox(graph)
  if (!remote) {
    written.set(node, node.text)
    items.delete(id)
    return
  }
  const local = written.get(node)
  if (local === undefined) return
  if (local === node.text) {
    items.delete(id)
    return
  }
  items.set(id, { id, local, current: node.text, label })
  if (items.size > 50) {
    const [oldest] = items.keys()
    items.delete(oldest)
  }
}

function canReview(store: EditorStore, offer: Offer) {
  const { graph, state } = store
  const rights = state.hostRestrictions
  if (rights.readOnly || rights.layerEdits !== 'all') return false
  const node = graph.getNode(offer.id)
  if (
    !node ||
    node.text !== offer.current ||
    written.get(node) !== offer.local ||
    cellLabel(graph, node) !== offer.label
  )
    return false
  if (!getNodeEditCapability(graph, node.id).editable) return false
  let layer: SceneNode | undefined = node
  while (layer) {
    if (layer.locked || !layer.visible) return false
    if (layer.id === state.currentPageId) return true
    layer = layer.parentId ? graph.getNode(layer.parentId) : undefined
  }
  return false
}

export function cellOffers(store: EditorStore) {
  void store.state.sceneVersion
  return [...inbox(store.graph).values()].filter((offer) => canReview(store, offer))
}

export function chooseCell(store: EditorStore, offer: Offer, restore: boolean) {
  const items = inbox(store.graph)
  if (items.get(offer.id) !== offer || !canReview(store, offer)) return false
  const node = store.graph.getNode(offer.id)
  if (!node) return false
  if (restore) {
    if (node.styleRuns.length || node.textPathData) return false
    store.updateNodeWithUndo(offer.id, { text: offer.local }, 'Restore local cell')
  } else written.delete(node)
  items.delete(offer.id)
  return true
}
