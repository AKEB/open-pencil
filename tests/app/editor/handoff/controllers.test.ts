import { test, expect } from 'bun:test'

import { pollPads } from '@/app/editor/handoff/controllers'

test('179 | an unplugged controller must not pay twice when reconnected with a held trigger', () => {
  let state = new Map<number, { id: string; keys: Set<number> }>()
  const read = (level: number, x = 0, id = 'A') => {
    const result = pollPads(state, [
      null,
      {
        connected: level >= 0,
        mapping: 'standard',
        index: 1,
        id,
        axes: [x, 0],
        buttons: Array.from({ length: 8 }, (_, i) => ({
          pressed: i === 7 && level > 0,
          value: i === 7 ? level : 0
        }))
      }
    ])
    state = result.next
    return [...result.pressed]
  }
  expect(read(0, 1)).toEqual([])
  expect(read(0)).toEqual([])
  expect(read(0, 0.8)).toEqual([15])
  expect(read(0.8)).toEqual([7])
  expect(read(0.4)).toEqual([])
  expect(read(0.8)).toEqual([])
  expect(read(-1)).toEqual([])
  expect(read(1)).toEqual([])
  expect(read(1, 0, 'B')).toEqual([])
  expect(read(0, 0, 'B')).toEqual([])
  expect(read(0.8, 0, 'B')).toEqual([7])
})
