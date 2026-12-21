import { expect, test } from 'bun:test'

import { progress, timing, transitionFallback } from '@/app/editor/handoff/transition'
test('a publisher sees which animations will change before sharing the checkout', () => {
  const step = { motion: 'SMART_ANIMATE', duration: 450 }
  expect(transitionFallback(step, true)).toBe('dissolve')
  expect(transitionFallback(step, false)).toBe('instant')
  expect(transitionFallback({ motion: 'DISSOLVE', duration: 3000 }, true)).toBe('duration')
  expect(transitionFallback({ motion: 'DISSOLVE', duration: 500 }, true)).toBeUndefined()
})
test('a designer can tune an overshooting transition without leaving the receipt displaced at the end', () => {
  const curve = { easing: 'CUSTOM_CUBIC', easingFunction: [0.25, 0, 0.75, 1] }
  expect(progress(0.5, curve)).toBeCloseTo(0.5)
  expect(progress(0.25, curve)).toBeLessThan(0.25)
  expect(timing(curve)).toBe('cubic-bezier(0.25,0,0.75,1)')
  const spring = { easing: 'CUSTOM_SPRING', duration: 1000, easingFunction: [100, 4, 1] }
  expect(progress(0, spring)).toBe(0)
  expect(progress(0.3, spring)).toBeGreaterThan(1)
  expect(progress(1, spring)).toBe(1)
  for (const damping of [4, 20, 50])
    expect(Number.isFinite(progress(0.5, { ...spring, easingFunction: [100, damping, 1] }))).toBe(
      true
    )
  expect(progress(0.5, { ...spring, easingFunction: [-10, 0, 0] })).toBe(0.5)
})

test('a viewer cancelling at halfway cannot be overtaken by a frame still decoding from the previous screen', async () => {
  const { playFrames } = await import('@/app/editor/handoff/transition')
  let time = 0
  const controller = new AbortController()
  const shown: number[] = [],
    released: number[] = []
  await playFrames({
    duration: 1000,
    signal: controller.signal,
    now: () => time,
    wait: async () => {
      time += 250
    },
    render: async (t) => {
      if (t === 0.5) controller.abort()
      return String(t)
    },
    publish: (url) => shown.push(Number(url)),
    release: (url) => released.push(Number(url))
  })
  expect(shown).toEqual([0, 0.25])
  expect(released).toEqual([0.5])
})
