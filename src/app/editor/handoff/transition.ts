import type { PrototypeAction } from '@open-pencil/scene-graph'

import { curveProgress } from './timeline'
type Settings = Pick<PrototypeAction, 'duration' | 'easing' | 'easingFunction'>
export function transitionFallback(
  step: Pick<PrototypeAction, 'motion' | 'duration'>,
  offline: boolean
) {
  if (!step.motion || step.motion === 'INSTANT_TRANSITION' || !step.duration) return undefined
  if (!offline) return 'instant'
  if (step.motion === 'SMART_ANIMATE') return 'dissolve'
  return step.duration > 2000 ? 'duration' : undefined
}
export const handles = {
  CUSTOM_CUBIC: [
    ['X1', 0, 1, 0.25],
    ['Y1', -2, 3, 0.1],
    ['X2', 0, 1, 0.25],
    ['Y2', -2, 3, 1]
  ],
  CUSTOM_SPRING: [
    ['Stiffness', 1, 1000, 160],
    ['Damping', 1, 100, 20],
    ['Mass', 0.1, 20, 1]
  ]
} as const
export function parameters(kind?: string) {
  if (kind === 'CUSTOM_CUBIC' || kind === 'CUSTOM_SPRING') return handles[kind]
  return []
}
function valid(step: Settings) {
  const fields = parameters(step.easing),
    values = step.easingFunction
  if (!fields.length || !values || fields.length !== values.length) return false
  return fields.every(
    ([, min, max], i) => Number.isFinite(values[i]) && values[i] >= min && values[i] <= max
  )
}
// Displacement from rest for a damped unit step. Settle smoothly at the authored deadline.
function spring(t: number, seconds: number, [stiffness, damping, mass]: number[]) {
  const a = damping / (2 * mass),
    disc = a * a - stiffness / mass
  const s = seconds * t
  const w = Math.sqrt(Math.abs(disc))
  let residual: number
  if (w < 1e-6) residual = (1 + a * s) * Math.exp(-a * s)
  else if (disc < 0) residual = Math.exp(-a * s) * (Math.cos(w * s) + (a / w) * Math.sin(w * s))
  else residual = ((a + w) * Math.exp((-a + w) * s) - (a - w) * Math.exp((-a - w) * s)) / (2 * w)
  const finish = Math.max(0, (t - 0.85) / 0.15)
  return 1 - residual * (1 - finish * finish * (3 - 2 * finish))
}
export function progress(t: number, step: Settings = {}) {
  if (t <= 0 || t >= 1) return t
  const kind = step.easing
  if (kind === 'LINEAR') return t
  if (kind === 'IN_CUBIC') return t ** 3
  if (kind === 'OUT_CUBIC') return 1 - (1 - t) ** 3
  const p = step.easingFunction
  if (p && valid(step)) {
    if (kind === 'CUSTOM_CUBIC') return curveProgress([p[0], p[1], p[2], p[3]], t)
    return spring(t, (step.duration ?? 300) / 1000, p)
  }
  return t * t * (3 - 2 * t)
}
export function timing(step: Settings = {}) {
  if (valid(step)) {
    if (step.easing === 'CUSTOM_CUBIC')
      return 'cubic-bezier(' + step.easingFunction?.join(',') + ')'
    const value =
      'linear(' +
      Array.from({ length: 121 }, (_, i) => progress(i / 120, step).toFixed(5)).join(',') +
      ')'
    if (typeof CSS === 'undefined' || CSS.supports('animation-timing-function', value)) return value
  }
  const presets: Record<string, string> = {
    IN_CUBIC: 'ease-in',
    OUT_CUBIC: 'ease-out',
    LINEAR: 'linear'
  }
  return presets[step.easing ?? ''] ?? 'ease-in-out'
}

interface Playback {
  duration: number
  signal: AbortSignal
  render: (time: number) => Promise<string>
  publish: (url: string) => void
  release: (url: string) => void
  now?: () => number
  wait?: () => Promise<void>
}
export async function playFrames({
  duration,
  signal,
  render,
  publish,
  release,
  now = () => performance.now(),
  wait = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve())
    })
}: Playback) {
  if (!(duration > 0)) return
  const start = now()
  const active = () => !signal.aborted
  while (active()) {
    const t = (now() - start) / duration
    if (t >= 1) return
    const src = await render(t)
    if (!src) return
    if (signal.aborted) {
      release(src)
      return
    }
    publish(src)
    await wait()
  }
}
