import { test, expect } from 'bun:test'

import { pixelDiff, compareRegions, focusRegions } from '@/app/editor/handoff/pixels'
test('160 | the reviewer counts only selected pixels, once even where two layers overlap', () => {
  const base = new Uint8ClampedArray(100 * 4)
  const shot = new Uint8ClampedArray(base.length).fill(200)
  const area = { name: 'Selected', x: 2, y: 1, width: 4, height: 3 }
  const subset = focusRegions(base, shot, 10, [area, { ...area, x: 4 }])
  expect(subset.compared).toBe(18)
  expect(subset.data[0]).toBe(0)
  expect(subset.data[48]).toBe(200)
  expect(pixelDiff(base, subset.data, 10, 0).changed).toBe(18)
  expect(shot[0]).toBe(200)
})
test('160 | the developer can continue beyond a crowded first batch and inspect a 9px shift without assuming 17px is 16px', () => {
  const width = 96
  function sample(dx: number) {
    const buf = new Uint8ClampedArray(width * width * 4)
    for (let y = 30; y < 50; y++)
      for (let x = 30; x < 50; x++) buf.set([x, y, 75, 255], 4 * (y * width + x + dx))
    return buf
  }
  const region = { name: 'Badge', x: 30, y: 30, width: 20, height: 20 }
  for (const dx of [-17, -16, -9, 9, 16, 17]) {
    const result = compareRegions(sample(0), sample(dx), width, 0, [region], 16)
    expect(result.items[0].offset).toEqual(Math.abs(dx) > 16 ? undefined : [dx, 0])
    expect(result.items[0].outOfRange).toBe(Math.abs(dx) > 16)
  }
})
