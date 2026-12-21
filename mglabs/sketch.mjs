import { SceneGraph } from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
function check(ok, message = 'Invalid geometry archive') {
  if (!ok) throw new Error(message)
}
const fontWeight = new Map([
  ['Regular', 400],
  ['Medium', 500],
  ['SemiBold', 600],
  ['Bold', 700],
  ['Light', 300],
  ['Black', 900]
])
function sketchStyle(attributes, warn) {
  const style = {}
  const font = attributes.MSAttributedStringFontAttribute?.attributes
  if (font) {
    check(
      typeof font.name === 'string' &&
        font.name.length <= 256 &&
        Number.isFinite(font.size) &&
        font.size > 0 &&
        font.size <= 4096
    )
    const [, family, weight, italic] =
      /^(.+?)-(Regular|Medium|SemiBold|Bold|Light|Black)?(Italic)?$/.exec(font.name) ?? []
    if (!family || font.variation) warn()
    Object.assign(style, {
      fontFamily: family ?? font.name,
      fontSize: font.size,
      fontWeight: fontWeight.get(weight) ?? 400,
      italic: Boolean(italic)
    })
  }
  if (attributes.kerning !== undefined) {
    check(Number.isFinite(attributes.kerning) && Math.abs(attributes.kerning) <= 4096)
    style.letterSpacing = attributes.kerning
  }
  const color = attributes.MSAttributedStringColorAttribute
  if (color) {
    const { red: r, green: g, blue: b, alpha: a = 1 } = color
    check([r, g, b, a].every((x) => Number.isFinite(x) && x >= 0 && x <= 1))
    style.fills = [{ type: 'SOLID', visible: true, opacity: 1, color: { r, g, b, a } }]
  }
  if (attributes.paragraphStyle || attributes.underlineStyle || attributes.strikethroughStyle)
    warn()
  return style
}
function textProps(layer, props, warnings) {
  const { string: text, attributes: ranges = [] } = layer.attributedString
  check(
    typeof text === 'string' &&
      text.length <= 100000 &&
      Array.isArray(ranges) &&
      ranges.length <= 4096
  )
  let incomplete = false
  const warn = () => {
    incomplete = true
  }
  const base =
    layer.style?.textStyle?.encodedAttributes ??
    (ranges[0]?.location === 0 ? ranges[0].attributes : {})
  const initial = sketchStyle(base, warn)
  Object.assign(props, initial, { text, styleRuns: [] })
  let end = 0
  for (const { location: start, length, attributes } of ranges) {
    check(
      Number.isInteger(start) &&
        Number.isInteger(length) &&
        start >= end &&
        length >= 0 &&
        start + length <= text.length
    )
    end = start + length
    if (!length) continue
    const style = sketchStyle(attributes, warn)
    if (JSON.stringify(style) !== JSON.stringify(initial))
      props.styleRuns.push({ start, length, style })
  }
  if (incomplete || !initial.fontFamily) warnings.push({ type: 'typography', name: props.name })
}

// Sketch ZIP layout: https://developer.sketch.com/file-format/
export function readSketch({ read, raster }) {
  const doc = read('document.json')
  check(
    doc._class === 'document' &&
      Array.isArray(doc.pages) &&
      doc.pages.length > 0 &&
      doc.pages.length <= 500
  )
  const graph = new SceneGraph(),
    warnings = [],
    seen = new Set()
  const kinds = new Map(
    Object.entries({
      artboard: 'FRAME',
      symbolMaster: 'COMPONENT',
      symbolInstance: 'INSTANCE',
      group: 'GROUP',
      rectangle: 'RECTANGLE',
      oval: 'ELLIPSE',
      bitmap: 'RECTANGLE',
      text: 'TEXT'
    })
  )
  const masters = new Map(),
    instances = []
  let count = 0
  const cache = new Map()
  function photo(layer) {
    const path = layer.image?._ref
    if (cache.has(path)) return cache.get(path)
    const bytes = raster(path)
    if (!bytes) {
      warnings.push({ type: 'bitmap', name: layer.name, reason: 'Missing or unsupported image' })
      return []
    }
    const imageHash = computeImageHash(bytes)
    graph.images.set(imageHash, bytes)
    const fills = [
      {
        type: 'IMAGE',
        imageHash,
        imageScaleMode: 'FILL',
        visible: true,
        opacity: 1,
        color: BLACK
      }
    ]
    cache.set(path, fills)
    return fills
  }
  function paintFor(layer) {
    if (layer._class === 'bitmap') return structuredClone(photo(layer))
    const fills = []
    for (const f of layer.style?.fills ?? []) {
      if (f.isEnabled === false) continue
      if (f.fillType !== 0 || !f.color) {
        warnings.push({ type: 'paint', name: layer.name })
        continue
      }
      const { red: r, green: g, blue: b, alpha: a = 1 } = f.color
      check([r, g, b, a].every((x) => Number.isFinite(x) && x >= 0 && x <= 1))
      fills.push({ type: 'SOLID', visible: true, opacity: 1, color: { r, g, b, a } })
    }
    return fills
  }
  // Sketch can end a clipping chain before an ordinary sibling. Isolate
  // just that span, preserving local offsets and original override paths.
  const spans = new WeakSet()
  function isolate(parent) {
    if (!parent.layers?.some((layer) => layer.hasClippingMask)) return
    const layers = []
    let start = -1
    for (const layer of parent.layers) {
      if ((layer.shouldBreakMaskChain || layer.hasClippingMask) && start !== -1) {
        const masked = layers.splice(start)
        const { x, y, width, height } = masked[0].frame
        const group = {
          _class: 'group',
          name: 'Clipping group',
          frame: { x, y, width, height },
          layers: masked
        }
        for (const child of masked) {
          check(Number.isFinite(child.frame.x) && Number.isFinite(child.frame.y))
          child.frame.x -= x
          child.frame.y -= y
        }
        spans.add(group)
        layers.push(group)
        start = -1
      }
      if (layer.hasClippingMask) start = layers.length
      layers.push(layer)
    }
    parent.layers = layers
  }
  function visit(layer, parent, depth) {
    check(depth <= 100 && ++count <= 20000)
    const type = kinds.get(layer._class)
    const name = String(layer.name ?? layer._class).slice(0, 1024)
    if (!type) {
      warnings.push({ type: layer._class, name, reason: 'unsupported subtree' })
      return
    }
    const { x, y, width, height } = layer.frame
    check(
      [x, y, width, height].every((v) => Number.isFinite(v) && Math.abs(v) <= 1e7) &&
        width >= 0 &&
        height >= 0
    )
    const props = {
      name,
      x,
      y,
      width,
      height,
      visible: layer.isVisible !== false,
      locked: layer.isLocked === true
    }
    if (layer.hasClippingMask)
      Object.assign(props, {
        isMask: true,
        maskType: layer.clippingMaskMode === 1 ? 'ALPHA' : 'VECTOR',
        maskIsOutline: layer.clippingMaskMode !== 1
      })
    if (type === 'TEXT') textProps(layer, props, warnings)
    else if (type !== 'INSTANCE') props.fills = paintFor(layer)
    reportEffects(layer, name, props)
    if (type === 'INSTANCE') {
      const placeholder = graph.createNode('FRAME', parent, { ...props, fills: [] }).id
      instances.push({ layer, parent, props, placeholder })
      return
    }
    const node = graph.createNode(type, parent, props)
    const before = count,
      placed = instances.length
    isolate(layer)
    for (const child of layer.layers ?? []) visit(child, node.id, depth + 1)
    if (type === 'COMPONENT') {
      const id = layer.symbolID
      check(typeof id === 'string' && id.length > 0 && id.length <= 256 && !masters.has(id))
      masters.set(id, {
        layer,
        id: node.id,
        size: count - before,
        nested: instances.slice(placed)
      })
    }
  }
  function reportEffects(layer, name, props) {
    if (layer.rotation || layer.isFlippedHorizontal || layer.isFlippedVertical)
      warnings.push({ type: 'transform or mask', name })
    const borders = readBorders(layer.style, props)
    if (borders.length || layer.style?.shadows?.some((v) => v.isEnabled !== false))
      warnings.push({ type: 'borders or shadows', name })
  }
  for (const [i, item] of doc.pages.entries()) {
    const ref = item._ref
    check(typeof ref === 'string' && /^pages\/[a-zA-Z0-9_-]+$/.test(ref) && !seen.has(ref))
    seen.add(ref)
    const page = read(ref + '.json')
    check(page._class === 'page' && typeof page.name === 'string' && Array.isArray(page.layers))
    const target = i ? graph.addPage(page.name) : graph.getPages()[0]
    graph.updateNode(target.id, { name: page.name })
    isolate(page)
    for (const layer of page.layers) visit(layer, target.id, 0)
  }
  function swapSymbols(changes, layer, swaps, targets, symbolSuffix) {
    for (const { overrideName, value } of changes) {
      if (typeof overrideName !== 'string' || !overrideName.endsWith(symbolSuffix)) continue
      const target = targets.get(overrideName.slice(0, -symbolSuffix.length))
      const replacement = masters.get(value)
      if (
        target?.type !== 'INSTANCE' ||
        !replacement ||
        replacement.nested.length ||
        swaps.has(target.id)
      ) {
        warnings.push({
          type: 'override',
          name: layer.name,
          reason: 'Unknown or recursive symbol replacement'
        })
        continue
      }
      count += replacement.size
      check(count <= 20000)
      graph.swapInstanceComponent(target.id, replacement.id)
      if (graph.getNode(target.id)?.componentId !== replacement.id)
        warnings.push({
          type: 'override',
          name: layer.name,
          reason: 'Unsupported symbol replacement'
        })
      else swaps.set(target.id, replacement)
    }
  }
  function customize(layer, master, instance) {
    const changes = layer.overrideValues ?? []
    check(Array.isArray(changes) && changes.length <= 4096)
    if (!changes.length) return
    const targets = new Map()
    const swaps = new Map()
    function collect(source, target, path) {
      const id = source.do_objectID
      const key = path + id
      if (typeof id === 'string' && id.length <= 256)
        targets.set(key, targets.has(key) ? null : target)
      const children = graph.getChildren(target.id)
      for (const [i, child] of (
        source.layers ??
        (swaps.get(target.id) ?? masters.get(source.symbolID))?.layer.layers ??
        []
      ).entries()) {
        if (children[i]) collect(child, children[i], spans.has(source) ? path : key + '/')
      }
    }
    const children = graph.getChildren(instance.id)
    function indexTargets() {
      targets.clear()
      for (const [i, child] of (master.layer.layers ?? []).entries()) {
        if (children[i]) collect(child, children[i], '')
      }
    }
    indexTargets()
    // Resolve the target symbol before applying text overrides to its children.
    // Only expand leaf symbols here, so a swap cannot introduce recursive masters.
    const symbolSuffix = '_symbolID'
    swapSymbols(changes, layer, swaps, targets, symbolSuffix)
    if (swaps.size) indexTargets()
    for (const { overrideName, value } of changes) {
      if (typeof overrideName === 'string' && overrideName.endsWith(symbolSuffix)) continue
      const suffix = '_stringValue'
      const target =
        typeof overrideName === 'string' &&
        overrideName.endsWith(suffix) &&
        targets.get(overrideName.slice(0, -suffix.length))
      if (!target || target.type !== 'TEXT' || typeof value !== 'string' || value.length > 100000) {
        warnings.push({
          type: 'override',
          name: layer.name,
          reason: 'Unknown target or unsupported override'
        })
        continue
      }
      if (target.styleRuns.length)
        warnings.push({
          type: 'typography',
          name: target.name,
          reason: 'Local text uses the base style'
        })
      graph.updateNode(target.id, { text: value, styleRuns: [], derivedTextGlyphs: null })
      recordInstanceOverride(graph, target.id, ['text', 'styleRuns'])
    }
  }
  const placed = new Set(),
    active = new Set()
  function place(entry, depth = 0) {
    check(depth < 64 && !active.has(entry), 'Cyclic or excessive Sketch symbols')
    if (placed.has(entry)) return
    const { layer, parent, props, placeholder } = entry
    active.add(entry)
    expand()
    active.delete(entry)
    placed.add(entry)
    function expand() {
      const master = masters.get(layer.symbolID)
      if (!master) {
        warnings.push({
          type: 'symbolInstance',
          name: props.name,
          reason: 'Missing master'
        })
        return
      }
      if (!master.expanded) {
        for (const nested of master.nested) {
          place(nested, depth + 1)
          master.size += masters.get(nested.layer.symbolID)?.size ?? 0
        }
        master.expanded = true
      }
      count += master.size
      check(count <= 20000)
      const index = graph.getNode(parent).childIds.indexOf(placeholder)
      const node = graph.createInstance(master.id, parent, props)
      check(node)
      customize(layer, master, node)
      graph.deleteNode(placeholder)
      graph.insertChildAt(node.id, parent, index)
      const source = graph.getNode(master.id)
      if (source.width !== props.width || source.height !== props.height)
        warnings.push({ type: 'symbolSize', name: props.name })
    }
  }
  for (const item of instances) place(item)
  return { graph, warnings }
}

function readBorders(style, props) {
  const borders = (style?.borders ?? []).filter((b) => b.isEnabled !== false)
  const border = borders[0]
  if (
    borders.length === 1 &&
    border.fillType === 0 &&
    border.color &&
    [0, 1, 2].includes(border.position) &&
    !style?.borderOptions?.dashPattern?.length &&
    !border.contextSettings?.blendMode
  ) {
    const { red: r, green: g, blue: b, alpha: a = 1 } = border.color
    const opacity = border.contextSettings?.opacity ?? 1
    const weight = border.thickness
    check(
      [r, g, b, a, opacity].every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
        Number.isFinite(weight) &&
        weight >= 0 &&
        weight <= 10000
    )
    const align = ['CENTER', 'INSIDE', 'OUTSIDE'][border.position]
    props.strokes = [
      { type: 'SOLID', color: { r, g, b, a }, opacity, visible: true, align, weight }
    ]
    props.strokeAlign = align
    props.strokeWeight = weight
    borders.pop()
  }
  return borders
}
