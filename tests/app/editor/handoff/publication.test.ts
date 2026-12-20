import { test, expect } from 'bun:test'

import { postPresentation, validatePresentationSize } from '@/app/cloud/versions/publish'
import { encodeScrollKeys, type Slide } from '@/app/editor/handoff/presentation'

test('designer can stop before replacement, retry a lost acknowledgement, and cannot upload more than 24 MiB', async () => {
  const cap = 24 * 1024 * 1024
  expect(() => validatePresentationSize('a'.repeat(cap))).not.toThrow()
  expect(() => validatePresentationSize('a'.repeat(cap + 1))).toThrow('24 MiB')
  const calls: number[] = []
  const payload = 'a'.repeat(1600000)
  const stop = new AbortController()
  await expect(
    postPresentation(
      payload,
      async () => {
        stop.abort()
        return Response.json({ next: 1 })
      },
      stop.signal
    )
  ).rejects.toThrow()
  const result = await postPresentation(payload, async (body) => {
    const { part } = JSON.parse(body)
    calls.push(part)
    if (calls.length === 2) throw new TypeError('connection lost')
    return Response.json({ next: part + 1 })
  })
  expect(result.ok).toBe(true)
  expect(calls).toEqual([0, 1, 1, 2])
})

test('An ambiguous final acknowledgement never triggers a second replacement', async () => {
  const parts: number[] = []
  await expect(
    postPresentation('a'.repeat(1600000), async (raw) => {
      const command = JSON.parse(raw)
      parts.push(command.part)
      if (command.final) throw new TypeError('Final acknowledgement lost')
      return Response.json({ next: command.part + 1 })
    })
  ).rejects.toThrow('Final acknowledgement lost')
  expect(parts).toEqual([0, 1, 2])
})

test('a shared catalog scrolls back to the first view without replacing a designer shortcut', () => {
  const explicit = { x: 1, y: 1, w: 5, h: 5, key: 39, to: 8 }
  const slide: Slide = { image: 'data', left: 0, right: 2, down: 4, up: 3, links: [explicit] }
  const published = encodeScrollKeys(slide)
  expect(published.links).toEqual([
    explicit,
    { x: 0, y: 0, w: 0, h: 0, key: 33, to: 3 },
    { x: 0, y: 0, w: 0, h: 0, key: 34, to: 4 },
    { x: 0, y: 0, w: 0, h: 0, key: 37, to: 0 }
  ])
  expect(Object.keys(published).sort()).toEqual(['image', 'links'])
})
