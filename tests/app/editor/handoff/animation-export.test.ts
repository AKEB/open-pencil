import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { expectDefined } from '@open-pencil/test-support/assert'

import { encodePreview } from '@/app/editor/handoff/gif'
import { motionDetails } from '@/app/editor/handoff/motion-inspect'
import { saveTimeline } from '@/app/editor/handoff/timeline'
test('the implementation snippet and the timeline agree on timing, final state and reduced motion', () => {
  const { graph } = createEditor()
  const n = graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Private' })
  const keys = [
    { ms: 0, x: 100, y: 0, opacity: 0 },
    { ms: 700, x: 0, y: 0, opacity: 1 }
  ]
  const report = expectDefined(motionDetails({ ...n, pluginData: saveTimeline(n, keys) }))
  expect(report.CSS).toContain('700ms')
  expect(report.CSS).toContain('prefers-reduced-motion')
  expect(JSON.parse(report.JSON).keys).toEqual(keys)
  expect(report.React).not.toContain('Private')
})
test('a cancelled or oversized animation does not return a partial file', async () => {
  const a = new AbortController()
  const render = () => new Uint8ClampedArray(4)
  const bytes = await encodePreview(1, 1, 500, render, a.signal)
  expect(new TextDecoder().decode(bytes.slice(0, 6))).toBe('GIF89a')
  expect(bytes.at(-1)).toBe(59)
  await expect(encodePreview(1024, 1024, 10000, render, a.signal)).rejects.toThrow()
  a.abort()
  await expect(encodePreview(1, 1, 500, render, a.signal)).rejects.toThrow()
})
