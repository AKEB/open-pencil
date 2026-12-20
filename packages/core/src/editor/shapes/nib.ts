import * as v from 'valibot'

import type { SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

const nibSchema = v.strictObject({
  // Eight independent radii define the support polygon in tip coordinates.
  profile: v.optional(
    v.pipe(v.array(v.pipe(v.number(), v.finite(), v.minValue(0.1), v.maxValue(1))), v.length(8))
  ),
  response: v.optional(v.pipe(v.number(), v.finite(), v.minValue(0.25), v.maxValue(3))),
  width: v.pipe(v.number(), v.finite(), v.minValue(1), v.maxValue(128)),
  ratio: v.pipe(v.number(), v.finite(), v.minValue(0.1), v.maxValue(1)),
  angle: v.pipe(v.number(), v.finite(), v.minValue(-180), v.maxValue(180))
})
export type Nib = v.InferOutput<typeof nibSchema>
export function checkedNib(value: Nib) {
  return v.parse(nibSchema, value)
}
export function readPencilNib(node: SceneNode) {
  const raw = node.pluginData.find((p) => p.pluginId === 'mglabs-handoff' && p.key === 'nib')?.value
  if (!raw) return null
  const data = v.safeParse(
    v.pipe(
      v.string(),
      v.maxLength(4096),
      v.parseJson(),
      v.strictObject({ nib: nibSchema, pressure: v.string() })
    ),
    raw
  )
  return data.success ? data.output.nib : null
}

// Project the rotated elliptical nib onto the normal to each sample's tangent.
// The saved result uses standard filled vector contours, independent of this tool.
export function nibOutline(points: Vector[], force: number[], nib: Nib) {
  const left: Vector[] = [],
    right: Vector[] = []
  const angle = (nib.angle * Math.PI) / 180
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  const step = Math.max(1, Math.ceil(points.length / 2048))
  let pressure = ''
  function add(i: number) {
    const point = points[i]
    const prev = points[Math.max(0, i - step)]
    const next = points[Math.min(points.length - 1, i + step)]
    const dx = next.x - prev.x,
      dy = next.y - prev.y
    const length = Math.hypot(dx, dy)
    if (!length) return
    const nx = -dy / length,
      ny = dx / length
    const sample = force[i]
    const weight = Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 1
    const radius = (nib.width * (0.15 + 0.85 * weight ** (nib.response ?? 1))) / 2
    const u = nx * cos + ny * sin,
      vAxis = nib.ratio * (ny * cos - nx * sin)
    let upper = Math.hypot(u, vAxis),
      lower = -upper
    if (nib.profile) {
      upper = lower = 0
      for (const [k, r] of nib.profile.entries()) {
        const a = (k * Math.PI) / 4
        const support = r * (u * Math.cos(a) + vAxis * Math.sin(a))
        upper = Math.max(upper, support)
        lower = Math.min(lower, support)
      }
    }
    left.push({ x: point.x + nx * radius * upper, y: point.y + ny * radius * upper })
    right.push({ x: point.x + nx * radius * lower, y: point.y + ny * radius * lower })
    pressure += Math.round(weight * 15).toString(16)
  }
  for (let i = 0; i < points.length - 1; i += step) add(i)
  if (points.length) add(points.length - 1)
  if (left.length < 2) return null
  const vertices = [...left, ...right.reverse()]
  const segments = vertices.map((_, i) => ({
    start: i,
    end: (i + 1) % vertices.length,
    tangentStart: { x: 0, y: 0 },
    tangentEnd: { x: 0, y: 0 }
  }))
  const network: VectorNetwork = {
    vertices,
    segments,
    regions: [{ windingRule: 'NONZERO', loops: [segments.map((_, i) => i)] }]
  }
  return {
    network,
    pluginData: [
      { pluginId: 'mglabs-handoff', key: 'nib', value: JSON.stringify({ nib, pressure }) }
    ]
  }
}
