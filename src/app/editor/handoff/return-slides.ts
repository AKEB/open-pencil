import type { Element } from '@xmldom/xmldom'

import { createDocumentGraph } from '@open-pencil/core'
import { BLACK } from '@open-pencil/core/constants'
import { imageHeader, computeImageHash } from '@open-pencil/scene-graph/images'
import { createSlide, slideRows, type SlideTransition } from '@open-pencil/scene-graph/slides'
import { easingPreset } from '@open-pencil/scene-graph/variables'

import { pigment } from './palette'
import { first, slidePackage, slideText } from './slide-package'

function solid(root: Element | undefined, fallback: string) {
  const hex = first(first(root, 'solidFill'), 'srgbClr')?.getAttribute('val')
  return [
    {
      type: 'SOLID' as const,
      color: pigment(hex ? '#' + hex : fallback),
      visible: true,
      opacity: 1
    }
  ]
}
function dimension(item: Element | undefined, key: string, scale: number, positive = false) {
  const value = item?.getAttribute(key)
  const n = Number(value) * scale
  if (!value || !Number.isFinite(n) || Math.abs(n) > 20000 || (positive && n <= 0))
    throw new Error('Invalid slide dimensions')
  return n
}
function caption(item: Element, text: string, scale: number) {
  const style = first(item, 'rPr') ?? first(item, 'defRPr')
  const family = first(style, 'latin')?.getAttribute('typeface')
  const font = Number(style?.getAttribute('sz')) * 127 * scale
  return {
    text,
    name: text.slice(0, 60),
    fontFamily: family && /^[\p{L}\d][\p{L}\d -]{0,59}$/u.test(family) ? family : 'Inter',
    fontSize: font > 0 && font < 1000 ? font : 24,
    fontWeight: style?.getAttribute('b') === '1' ? 700 : 400,
    fills: solid(style, '#111111')
  }
}
interface Coordinates {
  sx: number
  sy: number
  x: number
  y: number
}
function bounds(transform: Element | undefined, space: Coordinates) {
  const pos = first(transform, 'off'),
    extent = first(transform, 'ext')
  if (!pos || !extent) return undefined
  return {
    x: dimension(pos, 'x', space.sx) + space.x,
    y: dimension(pos, 'y', space.sy) + space.y,
    width: dimension(extent, 'cx', space.sx, true),
    height: dimension(extent, 'cy', space.sy, true)
  }
}
type Deck = ReturnType<typeof createDocumentGraph>
type Box = NonNullable<ReturnType<typeof bounds>>
function placeShape(graph: Deck, parent: string, item: Element, box: Box, scale: number) {
  const shape = first(item, 'spPr')
  const kind = first(shape, 'prstGeom')?.getAttribute('prst')
  const text = slideText(item)
  const hasFill =
    shape && Array.from(shape.childNodes).some((node) => node.localName === 'solidFill')
  if (hasFill && (kind === 'rect' || kind === 'roundRect' || kind === 'ellipse')) {
    graph.createNode(kind === 'ellipse' ? 'ELLIPSE' : 'RECTANGLE', parent, {
      ...box,
      fills: solid(shape, '#ffffff')
    })
  } else if (!text) return false
  if (!text) return true
  if (text.length > 10000) throw new Error('Long text')
  graph.createNode('TEXT', parent, { ...box, ...caption(item, text, scale) })
  return true
}

function childExtent(size: Element, key: string) {
  const n = Number(size.getAttribute(key))
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error('Invalid group extent')
  return n
}
function groupSpace(transform: Element, box: Box) {
  const origin = first(transform, 'chOff'),
    size = first(transform, 'chExt')
  if (!origin || !size) return undefined
  const sx = box.width / childExtent(size, 'cx')
  const sy = box.height / childExtent(size, 'cy')
  return { sx, sy, x: -dimension(origin, 'x', sx), y: -dimension(origin, 'y', sy) }
}
function placeImage(
  graph: Deck,
  parent: string,
  item: Element,
  box: Box,
  links: Map<string, Uint8Array>,
  cache: Map<Uint8Array, string>
) {
  const id = first(first(item, 'blipFill'), 'blip')?.getAttribute('r:embed')
  const data = id && links.get(id)
  if (!data) return false
  let imageHash = cache.get(data)
  if (!imageHash) {
    const header = imageHeader(data)
    if (
      !header ||
      !['image/png', 'image/jpeg'].includes(header.type) ||
      !(header.width * header.height > 0) ||
      header.width * header.height > 16_000_000
    )
      return false
    imageHash = computeImageHash(data)
    graph.images.set(imageHash, data)
    cache.set(data, imageHash)
  }
  graph.createNode('RECTANGLE', parent, {
    ...box,
    fills: [
      { type: 'IMAGE', color: BLACK, imageHash, opacity: 1, visible: true, imageScaleMode: 'FILL' }
    ]
  })
  return true
}
function loadLayers(graph: Deck) {
  const cache = new Map<Uint8Array, string>()
  let count = 0
  function load(
    tree: Element,
    parent: string,
    space: Coordinates,
    links: Map<string, Uint8Array>,
    depth = 0
  ): number {
    if (depth > 16) throw new Error('Deep group')
    let skipped = 0
    for (const item of Array.from(tree.children)) {
      const kind = item.localName
      if (kind === 'nvGrpSpPr' || kind === 'grpSpPr') continue
      if (++count > 4000) throw new Error('Too many layers')
      const props = Array.from(item.children).find(
        (n) => n.localName === (kind === 'grpSp' ? 'grpSpPr' : 'spPr')
      )
      const transform = first(props, 'xfrm')
      const box = bounds(transform, space)
      if (
        !transform ||
        !box ||
        ['1', 'true'].includes(first(item, 'cNvPr')?.getAttribute('hidden') ?? '')
      ) {
        skipped++
        continue
      }
      if (kind === 'grpSp') {
        const child = groupSpace(transform, box)
        if (!child) {
          skipped++
          continue
        }
        const group = graph.createNode('GROUP', parent, box)
        skipped += load(item, group.id, child, links, depth + 1)
      } else if (
        kind === 'pic'
          ? !placeImage(graph, parent, item, box, links, cache)
          : kind !== 'sp' || !placeShape(graph, parent, item, box, space.sy)
      )
        skipped++
    }
    return skipped
  }
  return load
}
function slideTransition(current: Element, next?: Element): SlideTransition | null {
  const timing = first(current, 'transition')
  const incoming = first(next, 'transition')
  const push = first(incoming, 'push')
  const direction = push?.getAttribute('dir') ?? 'l'
  const pushes = new Map<string, SlideTransition['style']>([
    ['l', 'PUSH_FROM_RIGHT'],
    ['r', 'PUSH_FROM_LEFT'],
    ['d', 'PUSH_FROM_TOP'],
    ['u', 'PUSH_FROM_BOTTOM']
  ])
  let style: SlideTransition['style'] = first(incoming, 'fade') ? 'DISSOLVE' : 'NONE'
  if (push) style = pushes.get(direction) ?? 'NONE'
  const delay = timing?.getAttribute('advTm')
  const duration = incoming?.getAttributeNS(
    'http://schemas.microsoft.com/office/powerpoint/2010/main',
    'dur'
  )
  const speed = incoming?.getAttribute('spd')
  const automatic = !!delay && /^\d{1,7}$/.test(delay) && Number(delay) <= 3600000
  if (!automatic && style === 'NONE') return null
  return {
    style,
    easing: easingPreset('LINEAR'),
    duration:
      duration && /^\d{1,5}$/.test(duration)
        ? Math.min(60, Number(duration) / 1000)
        : (new Map([
            ['fast', 0.3],
            ['slow', 1]
          ]).get(speed ?? '') ?? 0.6),
    timing: automatic ? { type: 'AFTER_DELAY', delay: Number(delay) / 1000 } : { type: 'ON_CLICK' }
  }
}
export function returnSlides(input: Uint8Array) {
  const { order, xml, pictures, notes, size, external } = slidePackage(input)
  const width = Number(size?.getAttribute('cx'))
  if (!Number.isSafeInteger(width) || width < 1 || width > 100_000_000)
    throw new Error('Invalid width')
  const scale = 1280 / width
  const height = dimension(size, 'cy', scale, true)
  const graph = createDocumentGraph('slides', 'light')
  const page = graph.getPages()[0].id
  const initial = slideRows(graph, page)[0][0]
  if (!initial.parentId) throw new Error('Missing slide row')
  const parent = initial.parentId
  const place = loadLayers(graph)
  let skipped = 0
  const documents = order.map((part) => xml('ppt/slides/' + part))
  for (const [index, part] of order.entries()) {
    const frame = index ? createSlide(graph, parent) : initial
    const slide = documents[index]
    const tree = first(slide, 'spTree')
    if (!tree || !frame.slide) throw new Error('Missing slide')
    graph.updateNode(frame.id, {
      name: 'Slide ' + (index + 1),
      x: index * 1320,
      width: 1280,
      height,
      fills: solid(first(slide, 'bg'), '#ffffff'),
      slide: {
        ...frame.slide,
        skipped: ['0', 'false'].includes(slide.getAttribute('show') ?? ''),
        transition: slideTransition(slide, documents[index + 1]),
        notes: notes(part)
      }
    })
    skipped += place(tree, frame.id, { sx: scale, sy: scale, x: 0, y: 0 }, pictures(part))
  }
  return { graph, skipped, total: order.length, external }
}
