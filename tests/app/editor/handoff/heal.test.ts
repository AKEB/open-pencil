import { expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'

import { healMask, applyHealing } from '@/app/editor/handoff/heal'
import { paintKind } from '@/app/editor/handoff/retouch'

test('remove a red product label from an opaque blue field without touching its translucent edge or unselected pixels', () => {
  const w = 50,
    h = 20,
    pixels = new Uint8ClampedArray(w * h * 4),
    mask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const x = i % w,
      y = Math.floor(i / w)
    const red = x >= 11 && x <= 36 && y >= 4 && y <= 17
    pixels.set(red ? [230, 10, 20, 255] : [10, 70, 255, x === 0 ? 50 : 255], 4 * i)
    if (red) mask[i] = 1
  }
  const result = healMask(pixels, mask, w, h)
  for (let i = 0; i < w * h; i++)
    expect([...result.subarray(i * 4, i * 4 + 4)]).toEqual(
      mask[i] ? [10, 70, 255, 255] : [...pixels.subarray(i * 4, i * 4 + 4)]
    )
  expect(pixels[4 * (5 * w + 15)]).toBe(230)
  expect(() => healMask(pixels, mask.fill(1), w, h)).toThrow()
  expect(() => healMask(pixels, mask.fill(0), w, h)).toThrow()
})
test('a designer can undo a spot repair on one copy of the photo without changing another. A stale preview cannot overwrite a replacement or a locked photo', () => {
  const editor = createEditor(),
    g = editor.graph,
    page = editor.state.currentPageId
  const photo = () =>
    g.createNode('RECTANGLE', page, {
      fills: [
        {
          type: 'IMAGE',
          visible: true,
          opacity: 1,
          imageHash: 'old',
          color: { r: 1, g: 1, b: 1, a: 1 },
          filters: { contrast: 0.15 }
        }
      ]
    })
  const a = photo(),
    b = photo()
  expect(paintKind(g, page, a.id)).toBe('photo')
  editor.select([a.id])
  const commit = () => applyHealing(editor, a.id, 'old', new Uint8Array([1, 2, 3]))
  commit()
  expect(g.getNode(a.id)?.fills[0].imageHash).not.toBe('old')
  expect(g.getNode(a.id)?.fills[0].filters?.contrast).toBe(0.15)
  expect(() => commit()).toThrow()
  expect(g.getNode(b.id)?.fills[0].imageHash).toBe('old')
  editor.undo.undo()
  expect(g.getNode(a.id)?.fills[0].imageHash).toBe('old')
  g.updateNode(a.id, { locked: true })
  expect(() => commit()).toThrow()
})

test('a coloured detail finds a matching crop. Private, locked and hidden ancestors exclude a result even if it is the closest photo', async () => {
  const { searchablePhotos, similarity, thumbnail } =
    await import('@/app/editor/handoff/photo-search')
  const image = (color: number) => {
    const data = new Uint8ClampedArray(48 * 48 * 4)
    for (let i = 0; i < 48 * 48; i++) data.set([color, 80, 20, 255], 4 * i)
    return { data, width: 48, height: 48 }
  }
  const source = image(0),
    mask = new Uint8ClampedArray(source.data.length)
  for (let y = 4; y < 12; y++)
    for (let x = 12; x < 20; x++) {
      const i = y * 48 + x
      source.data[i * 4] = 245
      mask[i * 4 + 3] = 255
    }
  const query = thumbnail(source, mask)
  expect(similarity(query, image(240))).toBeGreaterThan(98)
  expect(similarity(query, image(0))).toBeLessThan(86)
  const s = createEditor(),
    g = s.graph,
    page = s.state.currentPageId
  const make = (parent: string, key: string) => {
    g.images.set(key, new Uint8Array([1]))
    return g.createNode('RECTANGLE', parent, {
      fills: [
        {
          type: 'IMAGE',
          imageHash: key,
          color: { r: 1, g: 1, b: 1, a: 1 },
          visible: true,
          opacity: 1
        }
      ]
    })
  }
  const match = make(page, 'allowed')
  for (const privacy of [
    { visible: false },
    { locked: true },
    { internalOnly: true },
    { opacity: 0 }
  ]) {
    const group = g.createNode('FRAME', page, privacy)
    make(group.id, group.id)
  }
  const results = () => [...searchablePhotos(g, page).values()]
  expect(results()).toEqual([match.id])
  g.updateNode(match.id, { visible: false })
  expect(results()).toEqual([])
})

test('remove a stamp over a gradient with a transparent margin, without training on the hidden original', () => {
  const width = 96,
    height = 64
  const clean = new Uint8ClampedArray(width * height * 4)
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < mask.length; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    clean.set([x * 2, y * 3, x + y, x < 5 ? 0 : 255], i * 4)
    if (x > 25 && x < 71 && y > 15 && y < 46) mask[i] = 255
  }
  for (const paint of [
    [255, 0, 255, 255],
    [5, 12, 0, 255]
  ]) {
    const input = clean.slice()
    mask.forEach((v, i) => {
      if (v) input.set(paint, 4 * i)
    })
    expect(healMask(input, mask, width, height)).toEqual(clean)
    expect(healMask(input, mask, width, height, false)).not.toEqual(clean)
  }
})

test('remove the store sticker from a striped fabric without blurring the weave or repainting the rest of the catalog', () => {
  const width = 140,
    height = 72,
    mask = new Uint8Array(width * height),
    original = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < mask.length; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    original.set([(x % 7) * 40, (y % 5) * 50, ((x + y) % 3) * 100, 255], 4 * i)
    if (x >= 44 && x < 73 && y >= 25 && y <= 47) mask[i] = 1
  }
  const labeled = original.slice()
  for (let i = 0; i < mask.length; i++) if (mask[i]) labeled.set([90, 50, 20, 255], 4 * i)
  expect(healMask(labeled, mask, width, height)).toEqual(original)
})
test('clean dust across a cutout without filling the hole or making the soft edge opaque', () => {
  const image = new Uint8ClampedArray(4 * 7 * 7)
  for (let i = 0; i < 49; i++) image.set([0, 60, 180, 255], 4 * i)
  const mask = new Uint8Array(49)
  for (const [i, alpha] of [0, 48, 175].entries()) {
    mask[23 + i] = 1
    image.set([240, 30, 0, alpha], 4 * (23 + i))
  }
  const result = healMask(image, mask, 7, 7)
  expect(Array.from(result.subarray(92, 104))).toEqual([
    240, 30, 0, 0, 0, 60, 180, 48, 0, 60, 180, 175
  ])
  expect(healMask(image, mask, 7, 7, true, false)[95]).toBe(255)
})
