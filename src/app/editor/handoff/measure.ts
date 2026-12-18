import * as v from 'valibot'

import type { SceneNode, SceneGraph } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { externalLink } from './playback'

export function field(node: SceneNode, key: string) {
  return node.pluginData.find((p) => p.pluginId === 'mglabs-handoff' && p.key === key)?.value
}
const schema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(
    v.object({ kind: v.picklist(['width', 'height', 'x', 'y']), target: v.optional(v.string()) })
  )
)
export type Measure = v.InferOutput<typeof schema>[number]
export function measures(node: SceneNode) {
  const result = v.safeParse(schema, field(node, 'measures'))
  return result.success ? result.output : []
}
const linksSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(v.object({ label: v.string(), url: v.string() }))
)
export function links(node: SceneNode) {
  const result = v.safeParse(linksSchema, field(node, 'links'))
  return result.success ? result.output.filter((l) => externalLink(l.url)) : []
}
const index = new WeakMap<
  SceneGraph,
  { page: string; revision: number; targets: ReadonlyMap<string, SceneNode | null> }
>()
export function anchors(
  graph: SceneGraph,
  page: string,
  revision?: number
): ReadonlyMap<string, SceneNode | null> {
  const cached = index.get(graph)
  if (cached && cached.page === page && cached.revision === revision) return cached.targets
  const map = new Map<string, SceneNode | null>()
  for (const n of graph.getAllNodes()) {
    const key = field(n, 'anchor')
    if (key && graph.pageOf(n.id) === page) map.set(key, map.has(key) ? null : n)
  }
  if (revision !== undefined) index.set(graph, { page, revision, targets: map })
  return map
}
export function dimension(
  g: SceneGraph,
  node: SceneNode,
  m: Measure,
  targets: ReturnType<typeof anchors>
) {
  const a = getAxisAlignedWorldBounds(node, g)
  const horizontal = m.kind === 'width' || m.kind === 'x'
  const axis = horizontal ? 'x' : 'y',
    size = horizontal ? 'width' : 'height'
  const side = horizontal ? 'y' : 'x',
    extent = horizontal ? 'height' : 'width'
  let start = a[axis],
    end = start + a[size],
    offset = a[side]
  const gap = m.kind === 'x' || m.kind === 'y'
  if (gap) {
    const target = m.target && targets.get(m.target)
    if (!target || target.id === node.id) return
    const b = getAxisAlignedWorldBounds(target, g)
    start = Math.min(end, b[axis] + b[size])
    end = Math.max(start, a[axis], b[axis])
    offset =
      Math.max(a[side], b[side]) +
      Math.max(0, Math.min(a[side] + a[extent], b[side] + b[extent]) - Math.max(a[side], b[side])) /
        2
  }
  return {
    horizontal,
    gap,
    value: Math.round((end - start) * 100) / 100,
    from: horizontal ? { x: start, y: offset } : { x: offset, y: start },
    to: horizontal ? { x: end, y: offset } : { x: offset, y: end }
  }
}
