import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import { field } from './plugin-field'

const numeric = (min: number, max: number) =>
  v.pipe(v.number(), v.finite(), v.minValue(min), v.maxValue(max))
const control = numeric(0, 1)
const frameSchema = v.strictObject({
  ms: v.pipe(numeric(0, 30000), v.integer()),
  x: numeric(-100, 100),
  y: numeric(-100, 100),
  opacity: numeric(0, 1),
  easing: v.optional(
    v.union([v.picklist(['linear', 'smooth']), v.strictTuple([control, control, control, control])])
  )
})
const trackSchema = v.pipe(
  v.array(frameSchema),
  v.minLength(2),
  v.maxLength(100),
  v.check((keys) => keys[0].ms === 0 && keys.every((key, i) => i === 0 || key.ms > keys[i - 1].ms))
)
export type MotionKey = v.InferOutput<typeof frameSchema>
export function timeline(n: SceneNode) {
  const stored = field(n, 'timeline')
  if (!stored) return undefined
  const result = v.safeParse(
    v.pipe(v.string(), v.maxLength(20000), v.parseJson(), trackSchema),
    stored
  )
  return result.success ? result.output : undefined
}
export function saveTimeline(n: SceneNode, keys: MotionKey[] | null) {
  const list = n.pluginData.filter((p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'timeline')
  if (keys) {
    const value = JSON.stringify(v.parse(trackSchema, keys))
    if (value.length > 20000) throw new Error('Motion track too large')
    list.push({
      pluginId: 'mglabs-handoff',
      key: 'timeline',
      value
    })
  }
  return list
}
function bezier(u: number, a: number, b: number) {
  const v = 1 - u
  return 3 * v * v * u * a + 3 * v * u * u * b + u * u * u
}
export function curveProgress(curve: MotionKey['easing'], t: number) {
  if (!Array.isArray(curve)) return curve === 'smooth' ? t * t * (3 - 2 * t) : t
  if (t <= 0 || t >= 1) return t
  let left = 0,
    right = 1
  for (let i = 0; i < 32; i++) {
    const u = (left + right) / 2
    if (bezier(u, curve[0], curve[2]) < t) left = u
    else right = u
  }
  return bezier((left + right) / 2, curve[1], curve[3])
}
export function seek(keys: MotionKey[], ms: number, reduced = false) {
  const last = keys[keys.length - 1]
  if (reduced || ms >= last.ms) return { ...last }
  if (ms <= 0) return { ...keys[0] }
  const i = keys.findIndex((key) => key.ms >= ms)
  const a = keys[i - 1],
    b = keys[i]
  const t = (ms - a.ms) / (b.ms - a.ms)
  const f = curveProgress(a.easing, t)
  return {
    ms,
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    opacity: a.opacity + (b.opacity - a.opacity) * f
  }
}
export function spline(key: MotionKey) {
  if (Array.isArray(key.easing)) return key.easing.join(' ')
  return key.easing === 'smooth' ? '0.333333 0 0.666667 1' : undefined
}
function splineTiming(keys: MotionKey[]) {
  const curves = keys.slice(0, -1)
  if (!curves.some(spline)) return ''
  return (
    ' calcMode="spline" keySplines="' +
    curves.map((key) => spline(key) ?? '0 0 1 1').join(';') +
    '"'
  )
}
export function motionSVG(image: string, width: number, height: number, input: MotionKey[]) {
  const keys = v.parse(trackSchema, input)
  if (
    !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image) ||
    ![width, height].every((n) => Number.isFinite(n) && n > 0 && n <= 16384)
  )
    throw new Error('Invalid image')
  const duration = keys[keys.length - 1].ms
  const timing =
    'dur="' +
    duration +
    'ms" keyTimes="' +
    keys.map((k) => k.ms / duration).join(';') +
    '" fill="freeze"' +
    splineTiming(keys)
  const positions = keys.map((k) => (k.x * width) / 100 + ' ' + (k.y * height) / 100).join(';')
  const alpha = keys.map((k) => k.opacity).join(';')
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '"><image href="' +
    image +
    '" width="' +
    width +
    '" height="' +
    height +
    '"><animateTransform attributeName="transform" type="translate" values="' +
    positions +
    '" ' +
    timing +
    '/><animate attributeName="opacity" values="' +
    alpha +
    '" ' +
    timing +
    '/></image></svg>'
  )
}
export function parseTrack(json: string) {
  return v.parse(v.pipe(v.string(), v.maxLength(20000), v.parseJson(), trackSchema), json)
}
