import * as v from 'valibot'

import { computeLayout } from '@open-pencil/core/layout'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash, imageHeader } from '@open-pencil/scene-graph/images'

import { retouch } from './retouch'
import { previewLayout } from './sandbox'

function protectedLayer(node: SceneNode) {
  return (
    node.locked ||
    !node.visible ||
    node.internalOnly ||
    node.type === 'INSTANCE' ||
    node.type === 'COMPONENT' ||
    node.type === 'COMPONENT_SET'
  )
}
function* eligible(graph: SceneGraph, root: string) {
  const seen = new Set<string>()
  let ancestor = graph.getNode(root)?.parentId
  while (ancestor) {
    const node = graph.getNode(ancestor)
    if (!node || seen.has(ancestor) || protectedLayer(node)) return
    seen.add(ancestor)
    ancestor = node.parentId
  }
  const pending = [root]
  while (pending.length) {
    const id = pending.pop()
    if (id === undefined) break
    const node = graph.getNode(id)
    if (!node || seen.has(id) || protectedLayer(node)) continue
    seen.add(id)
    yield node
    for (const child of graph.getChildren(node.id)) pending.push(child.id)
  }
}

export function copySlots(graph: SceneGraph, root: string) {
  const items = []
  for (const n of eligible(graph, root)) {
    if (n.type === 'TEXT' && !n.styleRuns.length && /^@slot\/.+/.test(n.name))
      items.push({ id: n.id, label: n.name.slice(6), text: n.text })
  }
  return items
}

export function photoSlots(graph: SceneGraph, root: string) {
  const items = []
  for (const n of eligible(graph, root)) {
    if (
      n.type === 'RECTANGLE' &&
      /^@photo\/.+/.test(n.name) &&
      n.fills.length === 1 &&
      n.fills[0].type === 'IMAGE' &&
      n.fills[0].visible
    )
      items.push({ id: n.id, label: n.name.slice(7) })
  }
  return items
}

function applyPhotos(
  source: SceneGraph,
  scene: SceneGraph,
  id: string,
  photos: ReadonlyMap<string, Uint8Array>
) {
  if (!photos.size) return
  const allowed = new Set(photoSlots(source, id).map((slot) => slot.id))
  let bytes = 0
  // Preview scenes normally share the immutable image table with the active document.
  scene.images = new Map(source.images)
  for (const [key, data] of photos) {
    const target = scene.getNode(key)
    bytes += data.byteLength
    if (
      !target ||
      !allowed.has(key) ||
      bytes > 16 * 1024 * 1024 ||
      data.byteLength > 4 * 1024 * 1024
    )
      throw new Error('Invalid campaign image')
    const info = imageHeader(data)
    if (
      !info ||
      !['image/jpeg', 'image/png'].includes(info.type) ||
      info.width * info.height > 16000000
    )
      throw new Error('Unsupported photo')
    const imageHash = computeImageHash(data)
    scene.images.set(imageHash, data.slice())
    scene.updateNode(key, { fills: [{ ...target.fills[0], imageHash }] })
  }
}

export function campaignPreview(
  graph: SceneGraph,
  id: string,
  width: number,
  changes: Record<string, string>,
  photos: ReadonlyMap<string, Uint8Array> = new Map(),
  background?: string
) {
  const allowed = new Set(copySlots(graph, id).map((n) => n.id))
  const { scene, page } = previewLayout(graph, id, id, width)
  if (background) {
    const root = graph.getNode(id)
    if (root?.type !== 'FRAME' || !root.parentId || graph.getNode(root.parentId)?.type !== 'CANVAS')
      throw new Error('Unsupported background')
    const paint = retouch(graph, root.parentId, id, background)
    scene.updateNode(id, { fills: paint.fills })
  }
  for (const [key, text] of Object.entries(changes)) {
    if (!allowed.has(key) || typeof text !== 'string' || text.length > 500)
      throw new Error('Invalid campaign copy')
    scene.updateNode(key, { text, derivedTextGlyphs: null })
  }
  applyPhotos(graph, scene, id, photos)
  computeLayout(scene, id)
  return { scene, page }
}

// Only explicit, uniquely named text slots may cross file boundaries.
export function campaignTemplate(graph: SceneGraph, root: string, values: Record<string, string>) {
  const slots = copySlots(graph, root)
  if (
    !slots.length ||
    slots.length > 50 ||
    new Set(slots.map((s) => s.label)).size !== slots.length
  )
    return ''
  const text = slots.map(({ id, label }) => ({
    label,
    text: Object.hasOwn(values, id) ? values[id] : ''
  }))
  if (text.some((item) => !item.text.trim() || item.text.length > 500 || item.label.length > 100))
    return ''
  return JSON.stringify(text)
}
export function campaignFields(graph: SceneGraph, root: string, raw: string) {
  const data = v.parse(
    v.pipe(
      v.string(),
      v.maxLength(64000),
      v.parseJson(),
      v.array(
        v.strictObject({
          label: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
          text: v.pipe(v.string(), v.minLength(1), v.maxLength(500))
        })
      ),
      v.minLength(1),
      v.maxLength(50)
    ),
    raw
  )
  const slots = copySlots(graph, root)
  if (slots.length !== data.length || new Set(slots.map((s) => s.label)).size !== slots.length)
    throw new Error('Incompatible slots')
  const content = new Map(data.map((d) => [d.label, d.text]))
  return Object.fromEntries(
    slots.map(({ id, label }) => {
      const text = content.get(label)
      if (!text?.trim()) throw new Error('Slot missing')
      return [id, text]
    })
  )
}
