import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { inspectProperties } from './inspect'
import { field } from './measure'

const numericSchema = v.pipe(v.number(), v.finite())
const layerSchema = v.object({
  key: v.string(),
  id: v.string(),
  name: v.string(),
  parent: v.string(),
  x: numericSchema,
  y: numericSchema,
  width: numericSchema,
  height: numericSchema,
  values: v.record(v.string(), v.string())
})
const versionSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    version: v.string(),
    author: v.string(),
    date: v.string(),
    image: v.pipe(
      v.string(),
      v.maxLength(3000000),
      v.regex(/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/)
    ),
    layers: v.pipe(v.array(layerSchema), v.minLength(1))
  })
)
export type Version = v.InferOutput<typeof versionSchema>
type Layer = Version['layers'][number]
export function baseline(n: SceneNode) {
  const saved = field(n, 'baseline')
  if (!saved) return null
  const parsed = v.safeParse(versionSchema, saved)
  return parsed.success ? parsed.output : undefined
}
export function snapshot(graph: SceneGraph, root: SceneNode) {
  const origin = getAxisAlignedWorldBounds(root, graph)
  const layers: Layer[] = []
  const markers: { id: string; key: 'anchor'; value: string }[] = []
  const used = new Set<string>()
  function visit(n: SceneNode, parent: string) {
    const tag = field(n, 'anchor')
    let key = tag && !used.has(tag) ? tag : n.id
    if (used.has(key)) key = crypto.randomUUID()
    used.add(key)
    if (tag !== key) markers.push({ id: n.id, key: 'anchor', value: key })
    const b = getAxisAlignedWorldBounds(n, graph)
    const values = Object.fromEntries(inspectProperties(graph, n).rows)
    Object.assign(values, {
      name: n.name,
      type: n.type,
      visible: String(n.visible),
      text: n.text,
      rotation: String(n.rotation),
      opacity: String(n.opacity),
      layout: n.layoutMode
    })
    layers.push({
      id: n.id,
      key,
      parent,
      name: n.name,
      x: b.x - origin.x,
      y: b.y - origin.y,
      width: b.width,
      height: b.height,
      values
    })
    for (const c of graph.getChildren(n.id)) if (!c.internalOnly) visit(c, key)
  }
  visit(root, '')
  return { layers, markers }
}
export type ChangeKind = 'added' | 'removed' | 'moved' | 'order' | 'properties'
export interface Change {
  kind: ChangeKind
  before?: Layer
  after?: Layer
  details: string[]
}
export function compare(before: Layer[], after: Layer[]) {
  const old = new Map(before.map((n) => [n.key, n])),
    now = new Map(after.map((n) => [n.key, n]))
  const result: Change[] = []
  const previous = new Map<string, string>()
  const siblings = new Map<string, string>()
  for (const n of before) {
    if (!now.has(n.key)) result.push({ kind: 'removed', before: n, details: [] })
    else if (now.get(n.key)?.parent === n.parent) {
      previous.set(n.key, siblings.get(n.parent) ?? '')
      siblings.set(n.parent, n.key)
    }
  }
  siblings.clear()
  for (const n of after) {
    const a = old.get(n.key)
    if (!a) {
      result.push({ kind: 'added', after: n, details: [] })
      continue
    }
    function add(kind: ChangeKind, details: string[] = []) {
      result.push({ kind, before: a, after: n, details })
    }
    // A moved container carries its children with it. Compare local positions only.
    const movement = ['X', 'Y']
      .filter((k) => a.values[k] !== n.values[k])
      .map((k) => k + ' ' + a.values[k] + ' → ' + n.values[k])
    if (n.parent !== a.parent || movement.length) add('moved', movement)
    if (a.parent === n.parent) {
      if (previous.get(n.key) !== (siblings.get(n.parent) ?? '')) add('order')
      siblings.set(n.parent, n.key)
    }
    const keys = new Set([...Object.keys(n.values), ...Object.keys(a.values)])
    const diff = Array.from(keys)
      .filter((k) => k !== 'X' && k !== 'Y' && a.values[k] !== n.values[k])
      .map((k) => k + ' ' + (a.values[k] ?? '—') + ' → ' + (n.values[k] ?? '—'))
    if (diff.length) add('properties', diff)
  }
  return result
}
export async function png(bytes: Uint8Array) {
  if (bytes.byteLength > 2200000) throw new Error('size')
  const reader = new FileReader()
  return new Promise<string>((resolve, reject) => {
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Missing image'))
    reader.onerror = () => reject(reader.error ?? new Error('Image read failed'))
    reader.readAsDataURL(new Blob([bytes.slice()], { type: 'image/png' }))
  })
}

export function comparisonView(
  width: number,
  height: number,
  zoom: number,
  x: number,
  y: number,
  overlap: boolean,
  blend: number
) {
  const k = 1.12 / zoom
  const box = [(width * (1 - k)) / 2 + x, (height * (1 - k)) / 2 + y, width * k, height * k].join(
    ' '
  )
  return [0, 1].map((index) => ({
    box,
    style: overlap
      ? { gridArea: '1 / 1', opacity: index === 0 ? 1 : Math.max(0, Math.min(100, blend)) / 100 }
      : {}
  }))
}
