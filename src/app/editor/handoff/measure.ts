import * as v from 'valibot'

import type { SceneNode, SceneGraph } from '@open-pencil/scene-graph'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'

import { externalLink } from './playback'
import { field } from './plugin-field'
export { field }
const measureSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(
    v.object({
      kind: v.picklist(['width', 'height', 'x', 'y']),
      target: v.optional(v.string()),
      targetId: v.optional(v.string()),
      edge: v.optional(v.picklist(['start', 'end']))
    })
  )
)
export type Measure = v.InferOutput<typeof measureSchema>[number]
export function measures(node: SceneNode) {
  const result = v.safeParse(measureSchema, field(node, 'measures'))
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
type AnchorIndex = ReadonlyMap<string, readonly SceneNode[]>
const index = new WeakMap<SceneGraph, { page: string; revision: number; targets: AnchorIndex }>()
export function anchors(graph: SceneGraph, page: string, revision?: number): AnchorIndex {
  const cached = index.get(graph)
  if (cached?.page === page && cached.revision === revision) return cached.targets
  const map = new Map<string, SceneNode[]>()
  for (const n of graph.getAllNodes()) {
    const key = field(n, 'anchor')
    if (!key || graph.pageOf(n.id) !== page) continue
    const group = map.get(key)
    if (group) group.push(n)
    else map.set(key, [n])
  }
  if (revision !== undefined) index.set(graph, { page, revision, targets: map })
  return map
}
// Copies can share an anchor. Never measure a node against itself or guess
// between multiple peers when an old pin has no explicit selection.
export function measurementTarget(node: SceneNode, m: Measure, targets: AnchorIndex) {
  const group = m.target && targets.get(m.target)
  if (!group) return
  if (m.targetId) return group.find((n) => n.id === m.targetId && n.id !== node.id)
  if (group.length > 2) return
  const peers = group.filter((n) => n.id !== node.id)
  return peers.length === 1 ? peers[0] : undefined
}

const edgeMeasures = {
  left: { kind: 'x', edge: 'start' },
  right: { kind: 'x', edge: 'end' },
  top: { kind: 'y', edge: 'start' },
  bottom: { kind: 'y', edge: 'end' }
} as const

export function measureLabel(m: Measure): Measure['kind'] | keyof typeof edgeMeasures {
  if (m.kind === 'x' && m.edge) return m.edge === 'start' ? 'left' : 'right'
  if (m.kind === 'y' && m.edge) return m.edge === 'start' ? 'top' : 'bottom'
  return m.kind
}

export function measureOptions(g: SceneGraph, first: SceneNode, second: SceneNode): Measure[] {
  const a = getAxisAlignedWorldBounds(first, g)
  const b = getAxisAlignedWorldBounds(second, g)
  const contains = (outer: typeof a, inner: typeof a) =>
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  return contains(a, b) || contains(b, a)
    ? Object.values(edgeMeasures)
    : [{ kind: 'x' }, { kind: 'y' }]
}

export function dimension(
  g: SceneGraph,
  node: SceneNode,
  m: Measure,
  targets: ReturnType<typeof anchors>
) {
  return dimensionBetween(g, node, m, measurementTarget(node, m, targets))
}

export function dimensionBetween(
  g: SceneGraph,
  node: SceneNode,
  m: Measure,
  target?: SceneNode | null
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
    if (!target || target.id === node.id) return undefined
    const b = getAxisAlignedWorldBounds(target, g)
    if (m.edge) {
      const first = m.edge === 'start' ? start : end
      const second = m.edge === 'start' ? b[axis] : b[axis] + b[size]
      start = Math.min(first, second)
      end = Math.max(first, second)
    } else {
      start = Math.min(end, b[axis] + b[size])
      end = Math.max(start, a[axis], b[axis])
    }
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
