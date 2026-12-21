import { test, expect } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { requestInpaint, compositeEdit } from '@/app/editor/handoff/inpaint'
import { retouch } from '@/app/editor/handoff/retouch'

test('a masked edit sends one approved request to the local model and leaves adjacent pixels and transparency untouched', async () => {
  const input = {
    width: 2,
    height: 1,
    image: new Uint8Array([1]),
    mask: new Uint8Array([2]),
    prompt: 'blue button'
  }
  let charged = 0
  const send = (url: string) =>
    requestInpaint(
      url,
      input,
      new AbortController().signal,
      async () => {
        charged++
      },
      async (target, options) => {
        expect(target).toBe('http://127.0.0.1:7860/sdapi/v1/img2img')
        expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
        expect(JSON.parse(String(options?.body))).toMatchObject({
          prompt: input.prompt,
          mask: 'Ag==',
          init_images: ['AQ==']
        })
        return Response.json({ images: ['Aw=='] })
      }
    )
  await expect(send('https://example.org')).rejects.toThrow()
  expect(charged).toBe(0)
  expect(await send('http://127.0.0.1:7860')).toEqual(new Uint8Array([3]))
  expect(charged).toBe(1)
  const pixels = (...values: number[]) => ({
    width: 2,
    height: 1,
    colorSpace: 'srgb' as const,
    data: new Uint8ClampedArray(values)
  })
  const source = pixels(12, 13, 14, 220, 32, 33, 34, 127)
  const mask = pixels(0, 0, 0, 0, 0, 0, 0, 255)
  const result = compositeEdit(source, mask, pixels(0, 0, 0, 255, 65, 66, 67, 255), true)
  expect([...result]).toEqual([12, 13, 14, 220, 65, 66, 67, 127])
})
test('a brand editor recolors a star without changing the polygon next to it', () => {
  const { graph, state } = createEditor()
  const fills = [
    { type: 'SOLID' as const, visible: true, opacity: 1, color: { r: 0, g: 0, b: 0, a: 1 } }
  ]
  const star = graph.createNode('STAR', state.currentPageId, { fills })
  const other = graph.createNode('POLYGON', state.currentPageId, { fills })
  graph.updateNode(star.id, retouch(graph, state.currentPageId, star.id, '{"hex":"#ff0000"}'))
  expect(star.fills[0].color.r).toBe(1)
  expect(other.fills[0].color.r).toBe(0)
})

test('invalid dimensions and cancelled edits cannot consume a credit or upload a photo', async () => {
  let billed = 0,
    sent = 0
  const attempt = (width: number, signal: AbortSignal) =>
    requestInpaint(
      'http://127.0.0.1:7860',
      { image: Uint8Array.of(1), mask: Uint8Array.of(2), width, height: 100, prompt: 'Restore' },
      signal,
      async () => {
        billed++
      },
      async () => {
        sent++
        throw new Error('unexpected send')
      }
    )
  for (const size of [0, -1, 4.2, Number.NaN, Infinity, 40001])
    await expect(attempt(size, new AbortController().signal)).rejects.toThrow()
  await expect(attempt(100, AbortSignal.abort())).rejects.toThrow()
  expect([billed, sent]).toEqual([0, 0])
})
test('cancel while charging stops the upload and a wrong-size reply cannot resize a slide', async () => {
  const job = new AbortController()
  let sent = false
  await expect(
    requestInpaint(
      'http://127.0.0.1:7860',
      {
        image: Uint8Array.of(1),
        mask: Uint8Array.of(2),
        width: 100,
        height: 100,
        prompt: 'Repair'
      },
      job.signal,
      async () => job.abort(),
      async () => {
        sent = true
        throw new Error('Unexpected upload')
      }
    )
  ).rejects.toThrow()
  expect(sent).toBe(false)
  const original = {
    width: 1,
    height: 1,
    colorSpace: 'srgb' as const,
    data: Uint8ClampedArray.of(0, 0, 0, 255)
  }
  expect(() => compositeEdit(original, original, { ...original, width: 2 }, true)).toThrow()
})
