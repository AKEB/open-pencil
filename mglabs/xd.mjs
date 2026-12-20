import { SceneGraph } from '@open-pencil/scene-graph'

function requireValue(valid) {
  if (!valid) throw new Error('Invalid or unsupported XD artwork')
}
function unit(n) {
  requireValue(Number.isFinite(n) && Math.abs(n) <= 1e7)
  return n
}
function size(n) {
  requireValue(unit(n) >= 0)
  return n
}
function color(paint, warn) {
  if (!paint || paint.type === 'none') return []
  const c = paint.color?.value
  if (paint.type !== 'solid' || paint.color?.mode !== 'RGB' || !c) {
    warn('unsupported paint ' + paint.type)
    return []
  }
  const { r, g, b } = c,
    opacity = paint.color.alpha ?? 1
  requireValue([r, g, b].every((x) => size(x) <= 255) && size(opacity) <= 1)
  return [
    { type: 'SOLID', color: { r: r / 255, g: g / 255, b: b / 255, a: 1 }, opacity, visible: true }
  ]
}
function appearance(layer, warn) {
  const style = layer.style ?? {}
  const stroke = style.stroke
  const strokes = color(stroke, warn).map((paint) => ({
    ...paint,
    weight: size(stroke.width ?? 1),
    align: { inside: 'INSIDE', outside: 'OUTSIDE' }[stroke.align] ?? 'CENTER'
  }))
  for (const prop of Object.keys(style))
    if (!['fill', 'stroke', 'font', 'opacity'].includes(prop)) warn('unsupported ' + prop)
  if (layer.effects) warn('unsupported effects')
  if (stroke?.dash || stroke?.dashArray) warn('stroke dashes')
  if (layer.meta?.ux?.interactions) warn('prototype interactions')
  const opacity = size(style.opacity ?? 1)
  requireValue(opacity <= 1)
  return { opacity, visible: layer.visible !== false, fills: color(style.fill, warn), strokes }
}
function textShape(layer, warn) {
  const text = layer.text?.rawText
  requireValue(typeof text === 'string' && text.length < 500000)
  const font = layer.style?.font
  const fontSize = size(font?.size ?? 16)
  const bounds = layer.text.frame ?? {}
  warn('approximate baseline, font and text runs')
  return {
    type: 'TEXT',
    x: 0,
    y: -fontSize,
    width: size(bounds.width ?? Math.max(1, text.length * fontSize * 0.6)),
    height: size(bounds.height ?? fontSize * 1.3),
    text,
    fontSize,
    fontFamily: typeof font?.family === 'string' ? font.family : 'Inter'
  }
}
function primitive(layer, warn) {
  if (layer.type === 'text') return textShape(layer, warn)
  const s = layer.shape
  if (layer.type !== 'shape') return null
  if (s?.type === 'rect') {
    const cornerRadius = Array.isArray(s.r) ? size(s.r[0] ?? 0) : size(s.r ?? 0)
    if (Array.isArray(s.r) && s.r.some((x) => x !== cornerRadius)) warn('unequal corner radii')
    return {
      type: 'RECTANGLE',
      x: unit(s.x ?? 0),
      y: unit(s.y ?? 0),
      width: size(s.width),
      height: size(s.height),
      cornerRadius
    }
  }
  if (s?.type === 'ellipse' || s?.type === 'circle') {
    const rx = size(s.rx ?? s.r),
      ry = size(s.ry ?? s.r)
    return {
      type: 'ELLIPSE',
      x: unit(s.cx) - rx,
      y: unit(s.cy) - ry,
      width: 2 * rx,
      height: 2 * ry
    }
  }
  return null
}
export function readXD({ paths, read }) {
  const index = read('resources/graphics/graphicContent.agc').artboards
  const ids = Object.keys(index)
  const graph = new SceneGraph(),
    warnings = []
  requireValue(ids.length > 0 && ids.length <= 500)
  const page = graph.getPages()[0].id
  graph.updateNode(page, { name: 'XD' })
  let count = 0
  const warn = (name, reason) => {
    if (warnings.length < 2000) warnings.push(name + ': ' + reason)
    else if (warnings.length === 2000) warnings.push('Additional warnings omitted')
  }
  function walk(node, parent, dx, dy, depth) {
    requireValue(depth <= 96 && ++count <= 100000)
    const name = String(node.name ?? node.type).slice(0, 500)
    const report = (reason) => warn(name, reason)
    const transform = node.transform ?? {}
    const x = unit(dx + unit(transform.tx ?? 0)),
      y = unit(dy + unit(transform.ty ?? 0))
    if ((transform.a ?? 1) !== 1 || (transform.d ?? 1) !== 1 || transform.b || transform.c)
      report('rotation, scaling or skew omitted')
    if (node.type === 'group') {
      report('group flattened, masks and component links omitted')
      if (node.visible === false) {
        report('hidden group omitted')
        return
      }
      requireValue(Array.isArray(node.group?.children))
      for (const child of node.group.children) walk(child, parent, x, y, depth + 1)
      return
    }
    const shape = primitive(node, report)
    if (!shape) {
      report('unsupported layer ' + (node.shape?.type ?? node.type))
      return
    }
    const { type, ...geometry } = shape
    graph.createNode(type, parent, {
      ...geometry,
      name,
      x: unit(x + shape.x),
      y: unit(y + shape.y),
      ...appearance(node, report)
    })
  }
  for (const id of ids) {
    requireValue(/^[a-zA-Z0-9_-]{1,128}$/.test(id))
    const metadata = index[id]
    const art = read('artwork/artboard-' + id + '/graphics/graphicContent.agc').children
    requireValue(
      art.length === 1 &&
        art[0].id === id &&
        art[0].type === 'artboard' &&
        Array.isArray(art[0].artboard?.children)
    )
    const name = String(metadata.name ?? id).slice(0, 500)
    const x = unit(metadata.x),
      y = unit(metadata.y)
    const screen = graph.createNode('FRAME', page, {
      name,
      x,
      y,
      width: size(metadata.width),
      height: size(metadata.height),
      clipsContent: true,
      ...appearance(art[0], (reason) => warn(name, reason))
    })
    for (const child of art[0].artboard.children) walk(child, screen.id, -x, -y, 0)
  }
  requireValue(
    paths.filter((path) => /^artwork\/artboard-[^/]+\/graphics\/graphicContent\.agc$/.test(path))
      .length === ids.length
  )
  if (paths.includes('artwork/pasteboard/graphics/graphicContent.agc'))
    warn('XD', 'pasteboard excluded')
  warn('XD', 'prototype links and shared assets are not imported')
  return { graph, warnings }
}
