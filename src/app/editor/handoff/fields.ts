import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds as bounds } from '@open-pencil/scene-graph/coordinate'

import { field } from './measure'

export type FormRegion = {
  x: number
  y: number
  w: number
  h: number
  slot?: number
  rows?: string[][]
  cards?: boolean
}
export function asField(node: SceneNode, on: boolean, slot = 0) {
  const data = node.pluginData.filter((p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'input')
  if (!Number.isInteger(slot) || slot < 0 || slot > 32) throw new Error('Invalid field number')
  if (on)
    data.push({ pluginId: 'mglabs-handoff', key: 'input', value: slot ? 'plain/' + slot : 'plain' })
  return data
}
export function inputSlot(node: SceneNode) {
  const value = field(node, 'input')
  if (value === 'plain') return 0
  return value && /^plain\/([1-9]|[12][0-9]|3[0-2])$/.test(value)
    ? Number(value.slice(6))
    : undefined
}
export function isField(node: SceneNode) {
  return node.type === 'RECTANGLE' && inputSlot(node) !== undefined
}
// The slot is a number. Entered values exist only during playback.
export function parseRows(source: string | undefined, allowEmpty = false) {
  if (!source || source.length > 12000) return undefined
  const rows = source
    .replaceAll('\r\n', '\n')
    .replace(/\n+$/, '')
    .split('\n')
    .map((line) => line.split('\t').map((cell) => cell.trim()))
  const headers = rows[0]
  if (
    (!allowEmpty && rows.length < 2) ||
    rows.length > 51 ||
    !headers.length ||
    headers.length > 8 ||
    headers.some((h) => !h) ||
    new Set(headers).size !== headers.length
  )
    return undefined
  if (rows.some((row) => row.length !== headers.length || row.some((cell) => cell.length > 100)))
    return undefined
  return rows
}
function region(node: SceneNode) {
  if (node.type !== 'RECTANGLE') return undefined
  if (isField(node)) return { slot: inputSlot(node) }
  const rows = parseRows(field(node, 'records'), field(node, 'cards') === '1')
  if (!rows) return undefined
  const slot = Number(field(node, 'recordsSlot'))
  if (Number.isInteger(slot) && slot >= 1 && slot + rows[0].length <= 33) return { rows, slot }
  return { rows }
}
export function formRegions(graph: SceneGraph, frame: SceneNode) {
  const root = bounds(frame, graph)
  const fields: FormRegion[] = []
  function clipped(box: typeof root, clip: typeof root) {
    return (
      box.width <= 0 ||
      box.height <= 0 ||
      box.x < clip.x ||
      box.y < clip.y ||
      box.x + box.width > clip.x + clip.width ||
      box.y + box.height > clip.y + clip.height
    )
  }
  function walk(parent: SceneNode, clip: typeof root) {
    for (const node of graph.getChildren(parent.id)) {
      if (fields.length >= 32) return
      if (!node.visible || node.internalOnly || node.opacity === 0) continue
      const part = region(node)
      if (!node.childIds.length && !part) continue
      const box = bounds(node, graph)
      if (part) {
        if (clipped(box, clip)) continue
        const { slot, rows } = part
        const item: FormRegion = {
          x: (100 * (box.x - root.x)) / root.width,
          y: (100 * (box.y - root.y)) / root.height,
          w: (100 * box.width) / root.width,
          h: (100 * box.height) / root.height
        }
        if (slot) item.slot = slot
        if (rows) item.rows = rows
        if (rows && field(node, 'cards') === '1') item.cards = true
        fields.push(item)
      } else if (node.clipsContent) {
        const x = Math.max(clip.x, box.x),
          y = Math.max(clip.y, box.y)
        const width = Math.min(clip.x + clip.width, box.x + box.width) - x
        const height = Math.min(clip.y + clip.height, box.y + box.height) - y
        if (width > 0 && height > 0) walk(node, { x, y, width, height })
      } else walk(node, clip)
    }
  }
  if (frame.visible && frame.opacity > 0 && root.width > 0 && root.height > 0) walk(frame, root)
  return fields
}
