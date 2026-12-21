import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

const bounded = (min: number, max: number) =>
  v.pipe(v.number(), v.finite(), v.minValue(min), v.maxValue(max))
const poseSchema = v.pipe(
  v.string(),
  v.maxLength(512),
  v.parseJson(),
  v.strictObject({
    x: bounded(-70, 70),
    y: bounded(-70, 70),
    z: bounded(-180, 180),
    pivotX: bounded(0, 100),
    pivotY: bounded(0, 100),
    depth: bounded(2, 10)
  })
)
const factor = bounded(-1000, 1000)
const translation = bounded(-1e7, 1e7)
const affineSchema = v.pipe(
  v.string(),
  v.maxLength(256),
  v.parseJson(),
  v.strictTuple([factor, factor, translation, factor, factor, translation])
)
export function planeProjection(node: SceneNode) {
  if (node.type !== 'FRAME' && node.type !== 'GROUP') return undefined
  let affine: string | undefined
  for (const field of node.pluginData) {
    if (field.pluginId !== 'mglabs-handoff') continue
    if (field.key === 'projection') return field.value
    if (field.key === 'xdAffine') affine = field.value
  }
  return affine
}
// Homography in local coordinates. Fit the four projected corners into the
// original export rectangle without stretching or changing the layout.
export function perspectiveMatrix(node: SceneNode) {
  const raw = planeProjection(node)
  if (!raw || node.width <= 0 || node.height <= 0) return undefined
  if (raw.startsWith('[')) {
    const affine = v.safeParse(affineSchema, raw)
    if (!affine.success) return undefined
    const [a, c, x, b, d, y] = affine.output
    if (Math.abs(a * d - b * c) <= 1e-8) return undefined
    return [a, c, x, b, d, y, 0, 0, 1]
  }
  const parsed = v.safeParse(poseSchema, raw)
  if (!parsed.success) return undefined
  const p = parsed.output,
    w = node.width,
    h = node.height
  const angle = Math.PI / 180
  const x = p.x * angle,
    y = p.y * angle,
    z = p.z * angle
  const ox = (w * p.pivotX) / 100,
    oy = (h * p.pivotY) / 100
  const a = Math.cos(z) * Math.cos(y),
    b = Math.cos(z) * Math.sin(y) * Math.sin(x) - Math.sin(z) * Math.cos(x)
  const c = Math.sin(z) * Math.cos(y),
    d = Math.sin(z) * Math.sin(y) * Math.sin(x) + Math.cos(z) * Math.cos(x)
  const e = Math.sin(y) / (w * p.depth),
    f = (-Math.cos(y) * Math.sin(x)) / (w * p.depth)
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    bottom = -Infinity
  for (const u of [-ox, w - ox])
    for (const v of [-oy, h - oy]) {
      const k = 1 + e * u + f * v
      if (k < 0.05) return undefined
      const px = (a * u + b * v) / k,
        py = (c * u + d * v) / k
      l = Math.min(l, px)
      r = Math.max(r, px)
      t = Math.min(t, py)
      bottom = Math.max(bottom, py)
    }
  const scale = Math.min(1, w / (r - l), h / (bottom - t))
  const tx = Math.max(-l * scale, Math.min(ox, w - r * scale)),
    ty = Math.max(-t * scale, Math.min(oy, h - bottom * scale))
  const k = 1 - e * ox - f * oy
  return [
    scale * a + tx * e,
    scale * b + tx * f,
    tx * k - scale * (a * ox + b * oy),
    scale * c + ty * e,
    scale * d + ty * f,
    ty * k - scale * (c * ox + d * oy),
    e,
    f,
    k
  ]
}
