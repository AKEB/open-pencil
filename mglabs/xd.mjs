import { SceneGraph } from '@open-pencil/scene-graph'
import { pixelLength } from '@open-pencil/scene-graph/text'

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
function linear(t) {
  return [unit(t.a ?? 1), unit(t.b ?? 0), unit(t.c ?? 0), unit(t.d ?? 1)]
}
function compose(parent, child) {
  const [a, b, c, d] = linear(parent),
    [e, f, g, h] = linear(child)
  const x = unit(child.tx ?? 0),
    y = unit(child.ty ?? 0)
  return {
    a: a * e + c * f,
    b: b * e + d * f,
    c: a * g + c * h,
    d: b * g + d * h,
    tx: a * x + c * y,
    ty: b * x + d * y
  }
}
function projected(shape, t, x, y, report) {
  const [a, b, c, d] = linear(t)
  const sx = Math.hypot(a, b),
    sy = Math.hypot(c, d)
  requireValue(sx > 0 && sy > 0)
  if (Math.abs(a * c + b * d) > 1e-6 * sx * sy) {
    if (
      Math.abs(a * d - b * c) > 1e-8 &&
      Math.max(sx, sy) <= 1000 &&
      shape.width > 0 &&
      shape.height > 0
    ) {
      const left = Math.min(0, a * shape.width) + Math.min(0, c * shape.height)
      const top = Math.min(0, b * shape.width) + Math.min(0, d * shape.height)
      const affine = [a, c, -left, b, d, -top]
      return {
        affine,
        x: unit(x + a * shape.x + c * shape.y + left),
        y: unit(y + b * shape.x + d * shape.y + top),
        width: size(Math.abs(a) * shape.width + Math.abs(c) * shape.height),
        height: size(Math.abs(b) * shape.width + Math.abs(d) * shape.height)
      }
    }
    report('degenerate transform approximated by oriented bounds')
  }
  const cx = shape.x + shape.width / 2,
    cy = shape.y + shape.height / 2
  const width = size(shape.width * sx),
    height = size(shape.height * sy)
  const patch = {
    x: unit(x + a * cx + c * cy - width / 2),
    y: unit(y + b * cx + d * cy - height / 2),
    width,
    height,
    rotation: (Math.atan2(b, a) * 180) / Math.PI,
    flipY: a * d - b * c < 0
  }
  if (shape.fontSize) {
    patch.fontSize = size(shape.fontSize * sy)
    if (shape.lineHeight) patch.lineHeight = pixelLength(size(shape.lineHeight.value * sy))
    if (shape.styleRuns)
      patch.styleRuns = shape.styleRuns.map((run) => ({
        ...run,
        style: { ...run.style, fontSize: size(run.style.fontSize * sy) }
      }))
  }
  if (shape.cornerRadius) patch.cornerRadius = size(shape.cornerRadius * Math.min(sx, sy))
  return patch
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
function typeStyle(fontStyle) {
  const italic = /italic|oblique/i.test(fontStyle)
  const weights = [
    [/black/i, 900],
    [/extra.?bold/i, 800],
    [/semi.?bold/i, 600],
    [/bold/i, 700],
    [/medium/i, 500],
    [/light/i, 300]
  ]
  return { italic, fontWeight: weights.find(([pattern]) => pattern.test(fontStyle))?.[1] ?? 400 }
}
function textRuns(layer, fontSize, length) {
  const ranges = layer.meta?.ux?.rangedStyles ?? []
  requireValue(Array.isArray(ranges) && ranges.length <= 4096)
  let start = 0
  const spans = []
  for (const run of ranges) {
    if (!run.length) continue
    requireValue(Number.isSafeInteger(run.length) && run.length > 0 && start + run.length <= length)
    const style = { ...typeStyle(run.fontStyle), fontSize: size(run.fontSize ?? fontSize) }
    if (typeof run.fontFamily === 'string') style.fontFamily = run.fontFamily
    spans.push({ start, length: run.length, style })
    start += run.length
  }
  return spans
}
function leading(layer, warn) {
  const lines = (layer.text.paragraphs ?? [])
    .flatMap((p) => p.lines ?? [])
    .map((line) => line[0]?.y)
  if (lines.length < 2 || !lines.every(Number.isFinite)) return
  const step = lines[1] - lines[0]
  if (step <= 0 || lines.some((y, i) => Math.abs(y - lines[0] - i * step) > 0.01)) {
    warn('uneven line grid')
    return
  }
  return pixelLength(size(step))
}
function positionedSize(layer, font, text, fontSize, measure) {
  if (!measure || !text || /[\n\r]/.test(text) || !font?.family || fontSize <= 0 || fontSize > 4096)
    return
  if ((layer.meta?.ux?.rangedStyles ?? []).filter((run) => run.length).length > 1) return
  const lines = (layer.text.paragraphs ?? []).flatMap((p) => p.lines ?? [])
  if (lines.length > 1) return
  const metrics = measure({ text, family: font.family, size: fontSize, ...typeStyle(font.style) })
  if (!metrics) return
  const first = lines[0]?.[0]
  return {
    x: unit(first?.x ?? 0),
    y: unit(first?.y ?? 0) - size(metrics.ascent),
    width: size(metrics.width),
    height: size(metrics.ascent + metrics.descent)
  }
}
function textShape(layer, warn, measure) {
  const text = layer.text?.rawText
  requireValue(typeof text === 'string' && text.length < 500000)
  const font = layer.style?.font
  const fontSize = size(font?.size ?? 16)
  const bounds = { ...layer.text.frame }
  if (bounds.y == null || bounds.width == null) {
    const measured = positionedSize(layer, font, text, fontSize, measure)
    if (measured) {
      for (const [prop, value] of Object.entries(measured)) bounds[prop] ??= value
      warn('positioned text measured with local fonts, verify font substitution')
    } else warn('estimated baseline or text advance')
  }
  const lineHeight = leading(layer, warn)
  return {
    type: 'TEXT',
    x: unit(bounds.x ?? 0),
    y: unit(bounds.y ?? -fontSize),
    ...typeStyle(font?.style),
    styleRuns: textRuns(layer, fontSize, text.length),
    ...(lineHeight ? { lineHeight } : {}),
    width: size(bounds.width ?? Math.max(1, text.length * fontSize * 0.6)),
    height: size(bounds.height ?? fontSize * 1.3),
    text,
    fontSize,
    fontFamily: typeof font?.family === 'string' ? font.family : 'Inter'
  }
}
function primitive(layer, warn, measure) {
  if (layer.type === 'text') return textShape(layer, warn, measure)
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
export function readXD({ paths, read }, measure) {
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
  function groupLayer(node, parent, x, y, depth, report, name) {
    requireValue(Array.isArray(node.group?.children))
    if (node.group.mask || node.mask || node.meta?.ux?.symbolId)
      report('mask or component link omitted')
    const group = graph.createNode('GROUP', parent, { name, x, y, ...appearance(node, report) })
    for (const child of node.group.children)
      walk(
        { ...child, transform: compose(node.transform ?? {}, child.transform ?? {}) },
        group.id,
        0,
        0,
        depth + 1
      )
    const layers = graph.getChildren(group.id)
    if (!layers.length) {
      report('empty group')
      graph.updateNode(group.id, { width: 0, height: 0 })
      return
    }
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (const layer of layers) {
      left = Math.min(left, layer.x)
      top = Math.min(top, layer.y)
      right = Math.max(right, layer.x + layer.width)
      bottom = Math.max(bottom, layer.y + layer.height)
    }
    graph.updateNode(group.id, {
      x: unit(x + left),
      y: unit(y + top),
      width: size(right - left),
      height: size(bottom - top)
    })
    for (const layer of layers) graph.updateNode(layer.id, { x: layer.x - left, y: layer.y - top })
  }
  function walk(node, parent, dx, dy, depth) {
    requireValue(depth <= 96 && ++count <= 100000)
    const name = String(node.name ?? node.type).slice(0, 500)
    const report = (reason) => warn(name, reason)
    const transform = node.transform ?? {}
    const x = unit(dx + unit(transform.tx ?? 0)),
      y = unit(dy + unit(transform.ty ?? 0))
    if (node.type === 'group') {
      groupLayer(node, parent, x, y, depth, report, name)
      return
    }
    const shape = primitive(node, report, measure)
    if (!shape) {
      report('unsupported layer ' + (node.shape?.type ?? node.type))
      return
    }
    const { type, ...geometry } = shape
    const { affine, ...position } = projected(shape, transform, x, y, report)
    const attributes = { ...geometry, name, ...appearance(node, report) }
    if (!affine) {
      graph.createNode(type, parent, { ...attributes, ...position })
      return
    }
    // Keep the text and vector source editable in its original coordinate system.
    const wrapper = graph.createNode('GROUP', parent, {
      name: name + ' · XD',
      ...position,
      pluginData: [{ pluginId: 'mglabs-handoff', key: 'xdAffine', value: JSON.stringify(affine) }]
    })
    graph.createNode(type, wrapper.id, { ...attributes, x: 0, y: 0 })
    report('shear stored in an editable MGLabs group')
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
