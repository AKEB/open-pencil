import { uniq } from 'es-toolkit'

import { getAxisAlignedBoundsInParent } from '../coordinate'
import type { SceneGraph } from '../graph'
import type { Rect, Vector } from '../primitives'
import type { SceneNode } from '../types'
import { along, straightPieces, type ConnectorPiece } from './pieces'
import { OUTWARD, type ConnectorSide } from './sides'

export function avoidsCards(node: SceneNode) {
  return (
    node.connectorLineType === 'ELBOWED' &&
    node.connectorControlPoints.length === 0 &&
    node.pluginData.some(
      (p) => p.pluginId === 'mglabs-handoff' && p.key === 'route' && p.value === 'cards'
    )
  )
}
function intersects({ x, y, width, height }: Rect, a: Vector, b: Vector) {
  return (
    Math.max(a.x, b.x) > x &&
    Math.min(a.x, b.x) < x + width &&
    Math.max(a.y, b.y) > y &&
    Math.min(a.y, b.y) < y + height
  )
}
function simplify(points: Vector[]) {
  const path: Vector[] = []
  for (const p of points) {
    const a = path.at(-2),
      b = path.at(-1)
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) path.pop()
    path.push(p)
  }
  return straightPieces(path)
}
// Only rectangle edges and the two ports can introduce a useful bend. Search
// this finite grid instead of rasterizing a potentially very large canvas.
function detour(start: Vector, end: Vector, boxes: Rect[]) {
  const xs = uniq([start.x, end.x, ...boxes.flatMap((r) => [r.x, r.x + r.width])]).sort(
    (a, b) => a - b
  )
  const ys = uniq([start.y, end.y, ...boxes.flatMap((r) => [r.y, r.y + r.height])]).sort(
    (a, b) => a - b
  )
  const width = xs.length
  const index = (p: Vector) => ys.indexOf(p.y) * width + xs.indexOf(p.x)
  const point = (i: number) => ({ x: xs[i % width], y: ys[Math.floor(i / width)] })
  const first = index(start),
    last = index(end)
  const prev = new Int32Array(width * ys.length).fill(-1)
  prev[first] = first
  const q = [first]
  for (const current of q) {
    const p = point(current)
    if (current === last) {
      const path = [end]
      for (let n = last; n !== first; n = prev[n]) path.push(point(prev[n]))
      return path.reverse()
    }
    for (const next of [current + 1, current - 1, current + width, current - width]) {
      if (prev[next] !== -1) continue
      const b = point(next)
      if (p.x !== b.x && p.y !== b.y) continue
      if (boxes.some((box) => intersects(box, p, b))) continue
      prev[next] = current
      q.push(next)
    }
  }
  return null
}
export function avoidCards(
  graph: SceneGraph,
  node: SceneNode,
  sides: [ConnectorSide, ConnectorSide],
  pieces: ConnectorPiece[]
) {
  const parent = node.parentId
  if (!parent || !pieces.length || !avoidsCards(node)) return pieces
  const obstacles: Rect[] = []
  for (const n of graph.getChildren(parent)) {
    if (!n.visible || !['STICKY', 'SHAPE_WITH_TEXT', 'RECTANGLE', 'TEXT', 'FRAME'].includes(n.type))
      continue
    if (obstacles.length >= 64) return pieces
    const box = getAxisAlignedBoundsInParent([n], parent, graph)
    const gap = n.id === node.connectorStart?.nodeId || n.id === node.connectorEnd?.nodeId ? 0 : 10
    obstacles.push({
      x: box.x - gap,
      y: box.y - gap,
      width: box.width + 2 * gap,
      height: box.height + 2 * gap
    })
  }
  if (!pieces.some((piece) => obstacles.some((box) => intersects(box, piece.from, piece.to))))
    return pieces
  const a = pieces[0].from,
    b = pieces[pieces.length - 1].to
  const from = along(a, OUTWARD[sides[0]], 14),
    to = along(b, OUTWARD[sides[1]], 14)
  if (obstacles.some((box) => intersects(box, a, from) || intersects(box, b, to))) return pieces
  const path = detour(from, to, obstacles)
  return path ? simplify([a, ...path, b]) : pieces
}
