// Explicit conversion only. Refuse to write lossy conversions without acknowledgement.
import { createHash } from 'node:crypto'
import { readFile, writeFile, stat } from 'node:fs/promises'

import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { BLACK } from '@open-pencil/scene-graph/constants'
import { imageHeader, computeImageHash } from '@open-pencil/scene-graph/images'
import {
  canCreateInstance,
  copyLayerId,
  instanceLayerSource,
  instanceScope,
  recordInstanceOverride
} from '@open-pencil/scene-graph/instances'

import { penContent, fromPenText } from './penpot-text.mjs'
import { readSketch } from './sketch.mjs'
import { readXD } from './xd.mjs'

const zero = '00000000-0000-0000-0000-000000000000'
const matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
const shapeTypes = {
  frame: 'FRAME',
  rect: 'RECTANGLE',
  circle: 'ELLIPSE',
  group: 'GROUP',
  text: 'TEXT'
}
const penTypes = new Map(Object.entries(shapeTypes).map(([key, value]) => [value, key]))
function check(value, message = 'Invalid geometry archive') {
  if (!value) throw new Error(message)
}
function geometry(id, parentId, frameId, pageId, name, type, x, y, width, height) {
  const x2 = x + width,
    y2 = y + height
  return {
    id,
    parentId,
    frameId,
    pageId,
    name,
    type,
    x,
    y,
    width,
    height,
    rotation: 0,
    selrect: { x, y, x1: x, y1: y, x2, y2, width, height },
    points: [
      { x, y },
      { x: x2, y },
      { x: x2, y: y2 },
      { x, y: y2 }
    ],
    transform: matrix,
    transformInverse: matrix,
    proportionLock: false,
    fills: [],
    strokes: []
  }
}
function paint(fill) {
  if (fill.type !== 'SOLID' || fill.visible === false) return []
  return [
    {
      fillColor:
        '#' +
        [fill.color.r, fill.color.g, fill.color.b]
          .map((v) =>
            Math.round(255 * v)
              .toString(16)
              .padStart(2, '0')
          )
          .join(''),
      fillOpacity: fill.opacity * fill.color.a
    }
  ]
}
export function penpotExport(graph, name) {
  const files = {},
    warnings = []
  const pages = graph.getPages()
  const pageFiles = new Map(),
    groups = new Map(),
    relations = new Map()
  const provenance = (node) =>
    node.pluginData.find((value) => value.pluginId === 'mglabs-penpot' && value.key === 'source')
      ?.value
  for (const page of pages) {
    const source =
      provenance(page) ?? graph.getChildren(page.id).map(provenance).find(Boolean) ?? 'local'
    if (!groups.has(source))
      groups.set(source, {
        id: crypto.randomUUID(),
        name: groups.size ? page.name : name,
        features: ['components/v2', 'fdata/shape-data-type']
      })
    pageFiles.set(page.id, groups.get(source).id)
  }
  check(groups.size <= 32, 'Too many source documents')
  const nodeFiles = new Map()
  const keys = new Map(),
    components = new Map(),
    resources = new Map()
  for (const node of graph.getAllNodes()) {
    keys.set(node.id, crypto.randomUUID())
    nodeFiles.set(node.id, pageFiles.get(graph.pageOf(node.id)))
    if (node.type === 'COMPONENT') components.set(node.id, crypto.randomUUID())
  }
  function renderFill(base, f) {
    if (f.type !== 'IMAGE' || !f.visible) return paint(f)
    const data = graph.images.get(f.imageHash)
    const info = data && imageHeader(data)
    if (
      !info ||
      !['image/png', 'image/jpeg'].includes(info.type) ||
      info.width * info.height > 24000000 ||
      data.length > 8388608
    )
      return []
    const mediaKey = base + '/' + f.imageHash
    let image = resources.get(mediaKey)
    if (!image) {
      const id = crypto.randomUUID(),
        mediaId = crypto.randomUUID()
      image = { id, name: 'Photo', width: info.width, height: info.height, mtype: info.type }
      put(base + '/media/' + id, { ...image, mediaId, isLocal: true })
      put('objects/' + mediaId, {
        id: mediaId,
        bucket: 'file-media-object',
        contentType: info.type,
        size: data.length
      })
      files['objects/' + mediaId + (info.type === 'image/png' ? '.png' : '.jpg')] = data
      resources.set(mediaKey, image)
    }
    return [{ fillImage: image, fillOpacity: f.opacity }]
  }
  function put(key, value) {
    files[key + '.json'] = strToU8(JSON.stringify(value))
  }
  function unsupported(node, base) {
    if (
      node.effects.length ||
      node.strokes.length ||
      node.rotation ||
      node.layoutMode !== 'NONE' ||
      node.fills.some(
        (f) =>
          f.type !== 'SOLID' &&
          !(f.type === 'IMAGE' && f.imageScaleMode === 'FILL' && renderFill(base, f).length)
      ) ||
      node.prototypeClick ||
      node.prototypeRules.length ||
      node.pluginData.some((p) => p.pluginId !== 'mglabs-penpot' || p.key !== 'source') ||
      ((node.cornerRadius || node.independentCorners) &&
        !['rect', 'frame'].includes(penTypes.get(node.type)))
    )
      warnings.push({ layer: node.id, issue: 'geometry and solid fills only' })
  }
  for (const [index, page] of pages.entries()) {
    const fileId = pageFiles.get(page.id)
    const base = 'files/' + fileId
    const pageId = crypto.randomUUID(),
      prefix = base + '/pages/' + pageId
    put(prefix, { id: pageId, name: page.name, index, background: '#ffffff' })
    const root = geometry(zero, zero, zero, pageId, 'Root Frame', 'frame', 0, 0, 0.01, 0.01)
    function visit(node, parent, frame, depth) {
      check(depth < 128, 'Excessive nesting')
      const type = ['COMPONENT', 'INSTANCE'].includes(node.type) ? 'frame' : penTypes.get(node.type)
      if (!type) {
        warnings.push({ layer: node.id, issue: 'unsupported subtree', type: node.type })
        return []
      }
      unsupported(node, base)
      const item = geometry(
        keys.get(node.id),
        parent.id,
        frame,
        pageId,
        node.name,
        type,
        parent.x + node.x,
        parent.y + node.y,
        node.width,
        node.height
      )
      Object.assign(item, {
        hidden: !node.visible,
        blocked: node.locked,
        opacity: node.opacity,
        fills: node.fills.flatMap((f) => renderFill(base, f))
      })
      if (['rect', 'frame'].includes(item.type)) {
        const radii = node.independentCorners
          ? [node.topLeftRadius, node.topRightRadius, node.bottomRightRadius, node.bottomLeftRadius]
          : Array.from({ length: 4 }, () => node.cornerRadius)
        for (const [i, radius] of radii.entries()) item['r' + (i + 1)] = radius
      }
      const sourceId = instanceLayerSource(graph, node)?.id ?? node.componentId
      if (node.type === 'COMPONENT') {
        const id = components.get(node.id)
        put(base + '/components/' + id, {
          id,
          name: node.name,
          path: '',
          mainInstanceId: item.id,
          mainInstancePage: pageId
        })
        Object.assign(item, {
          componentId: id,
          componentFile: fileId,
          componentRoot: true,
          mainInstance: true
        })
      } else if (sourceId && keys.has(sourceId)) {
        item.shapeRef = keys.get(sourceId)
        const owner = nodeFiles.get(sourceId)
        if (owner && owner !== fileId) {
          relations.set(fileId + '/' + owner, [fileId, owner])
          item.componentFile = owner
        }
        if (node.type === 'INSTANCE' && components.has(node.componentId))
          Object.assign(item, {
            componentId: components.get(node.componentId),
            componentFile: owner ?? fileId,
            componentRoot: true
          })
      } else if (node.type === 'INSTANCE')
        warnings.push({ layer: node.id, issue: 'missing component' })
      if (type === 'text') {
        item.content = penContent(node, warnings, paint)
        item.growType = 'fixed'
      }
      if (type === 'frame' || type === 'group')
        item.shapes = graph
          .getChildren(node.id)
          .flatMap((c) => visit(c, item, type === 'frame' ? item.id : frame, depth + 1))
      put(prefix + '/' + item.id, item)
      return [item.id]
    }
    root.shapes = graph.getChildren(page.id).flatMap((c) => visit(c, root, zero, 0))
    put(prefix + '/' + zero, root)
  }
  const shared = new Set([...relations.values()].map(([, id]) => id))
  for (const header of groups.values())
    put('files/' + header.id, {
      ...header,
      version: 67,
      revn: 1,
      vern: 0,
      isShared: shared.has(header.id),
      hasMediaTrimmed: false,
      options: {}
    })
  put('manifest', {
    type: 'penpot/export-files',
    version: 1,
    generatedBy: 'MGLabs',
    refer: 'penpot',
    files: [...groups.values()],
    relations: [...relations.values()]
  })
  return { bytes: zipSync(files), warnings }
}

const rasterPath = /^(?:images|objects)\/[a-z0-9_-]+(?:\.(?:png|jpe?g))?$/i
export function xdImport(input, measure) {
  return readXD(archive(input, false, true), measure)
}
function archive(input, images = false, xd = false) {
  let total = 0,
    entries = 0
  const seen = new Set()
  const files = unzipSync(input, {
    filter(f) {
      check(
        ++entries <= 20000 && !seen.has(f.name) && !f.name.includes('..') && !f.name.startsWith('/')
      )
      seen.add(f.name)
      if (
        xd
          ? !f.name.endsWith('/graphics/graphicContent.agc')
          : !f.name.endsWith('.json') && !(images && rasterPath.test(f.name))
      )
        return false
      total += f.originalSize
      check(total <= 64 * 1024 * 1024 && f.originalSize <= 8 * 1024 * 1024, 'Archive too large')
      return true
    }
  })
  return {
    paths: Object.keys(files),
    raster(path) {
      if (typeof path !== 'string' || !rasterPath.test(path) || !Object.hasOwn(files, path)) return
      const bytes = files[path]
      const info = imageHeader(bytes)
      if (
        !info ||
        !['image/png', 'image/jpeg'].includes(info.type) ||
        info.width * info.height > 24000000
      )
        return
      return bytes
    },
    read(path) {
      check(Object.hasOwn(files, path))
      return JSON.parse(strFromU8(files[path]))
    }
  }
}
function fill(f) {
  if (!/^#[a-f0-9]{6}$/i.test(f.fillColor)) return []
  const [r, g, b] = f.fillColor
    .slice(1)
    .match(/../g)
    .map((s) => Number.parseInt(s, 16) / 255)
  return [{ type: 'SOLID', color: { r, g, b, a: 1 }, visible: true, opacity: f.fillOpacity ?? 1 }]
}
function readCorners(shape) {
  const corners = {}
  if (['frame', 'rect'].includes(shape.type)) {
    const radii = [
      shape.r1 ?? shape.rx ?? 0,
      shape.r2 ?? shape.rx ?? 0,
      shape.r3 ?? shape.rx ?? 0,
      shape.r4 ?? shape.rx ?? 0
    ]
    check(
      radii.every((n) => Number.isFinite(n) && n >= 0 && n <= 1e7),
      'Invalid radius'
    )
    const [topLeftRadius, topRightRadius, bottomRightRadius, bottomLeftRadius] = radii
    Object.assign(corners, {
      cornerRadius: topLeftRadius,
      independentCorners: radii.some((n) => n !== topLeftRadius),
      topLeftRadius,
      topRightRadius,
      bottomRightRadius,
      bottomLeftRadius
    })
  }
  return corners
}
export function penpotImport(input) {
  const { paths, read, raster } = archive(input, true)
  const manifest = read('manifest.json')
  check(
    manifest.type === 'penpot/export-files' &&
      manifest.version === 1 &&
      Array.isArray(manifest.files) &&
      manifest.files.length >= 1 &&
      manifest.files.length <= 32
  )
  const sources = new Set()
  const pages = manifest.files.flatMap(({ id }) => {
    check(typeof id === 'string' && /^[a-z0-9-]{1,80}$/i.test(id) && !sources.has(id))
    sources.add(id)
    const prefix = 'files/' + id + '/pages/'
    return paths
      .filter((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
      .map(read)
      .sort((a, b) => a.index - b.index)
      .map((page) => ({ page, prefix, file: id }))
  })
  check(pages.length)
  const graph = new SceneGraph(),
    warnings = []
  const refs = new Map(),
    links = [],
    masters = new Map(),
    media = new Map()
  function readPaint(f, file) {
    if (!f.fillImage) return fill(f)
    const id = file + '/' + f.fillImage.id
    if (!media.has(id)) {
      const path = 'files/' + file + '/media/' + f.fillImage.id + '.json'
      if (!paths.includes(path)) return []
      const resource = read(path)
      const base = 'objects/' + resource.mediaId
      const bytes = raster(base + '.png') ?? raster(base + '.jpg') ?? raster(base + '.jpeg')
      if (!bytes) return []
      const hash = computeImageHash(bytes)
      graph.images.set(hash, bytes)
      media.set(id, hash)
    }
    return [
      {
        type: 'IMAGE',
        imageHash: media.get(id),
        imageScaleMode: 'FILL',
        visible: true,
        opacity: f.fillOpacity ?? 1,
        color: BLACK
      }
    ]
  }
  function unsupportedShape(shape, fills, id) {
    if (
      shape.rotation ||
      shape.strokes?.length ||
      shape.interactions?.length ||
      shape.layout ||
      shape.fills?.length > fills.length
    )
      warnings.push({ id, issue: 'geometry and solid fills only' })
  }
  for (const [index, { page, prefix, file }] of pages.entries()) {
    const destination = index ? graph.addPage(page.name) : graph.getPages()[0]
    const pluginData =
      sources.size > 1 ? [{ pluginId: 'mglabs-penpot', key: 'source', value: file }] : []
    graph.updateNode(destination.id, { name: page.name, pluginData })
    const seen = new Set([zero])
    function walk(id, parent, x, y, depth, library = file) {
      check(depth < 128 && !seen.has(id))
      seen.add(id)
      const shape = read(prefix + page.id + '/' + id + '.json')
      check(shape.id === id)
      if (id === zero) return
      if (!Object.hasOwn(shapeTypes, shape.type)) {
        warnings.push({ id, issue: 'unsupported subtree', type: shape.type })
        return
      }
      check(
        [shape.x, shape.y, shape.width, shape.height].every(
          (n) => Number.isFinite(n) && Math.abs(n) < 1e7
        )
      )
      const fills = (shape.fills ?? []).flatMap((f) => readPaint(f, file))
      unsupportedShape(shape, fills, id)
      const master = shape.type === 'frame' && shape.mainInstance && shape.componentId
      const sourceData = parent === destination.id ? { pluginData } : {}
      const textProperties = shape.type === 'text' ? fromPenText(shape, warnings, fill) : {}
      const n = graph.createNode(master ? 'COMPONENT' : shapeTypes[shape.type], parent, {
        ...sourceData,
        ...readCorners(shape),
        name: shape.name,
        x: shape.x - x,
        y: shape.y - y,
        width: shape.width,
        height: shape.height,
        opacity: shape.opacity ?? 1,
        visible: !shape.hidden,
        locked: shape.blocked === true,
        fills,
        ...textProperties
      })
      check(!refs.has(file + '/' + id))
      refs.set(file + '/' + id, n.id)
      if (master) {
        check(!masters.has(file + '/' + master))
        masters.set(file + '/' + master, n.id)
      } else if (shape.shapeRef || shape.componentId) links.push([n, shape, library])
      for (const child of shape.shapes ?? [])
        walk(child, n.id, shape.x, shape.y, depth + 1, shape.componentFile ?? library)
    }
    for (const id of read(prefix + page.id + '/' + zero + '.json').shapes)
      walk(id, destination.id, 0, 0, 0)
  }
  resolveLinks()
  function resolveLinks() {
    const copies = new Map()
    const translated = []
    const targets = new Set()
    for (const [node, shape, file] of links) {
      const componentId = shape.componentId
        ? masters.get((shape.componentFile ?? file) + '/' + shape.componentId)
        : refs.get((shape.componentFile ?? file) + '/' + shape.shapeRef)
      if (
        !componentId ||
        componentId === node.id ||
        (shape.componentFile && !sources.has(shape.componentFile))
      ) {
        warnings.push({ id: shape.id, issue: 'unresolved component reference' })
        continue
      }
      if (shape.componentId) {
        check(
          shape.type === 'frame' && canCreateInstance(graph, componentId, node.parentId),
          'Invalid component hierarchy'
        )
        graph.updateNode(node.id, { type: 'INSTANCE' })
      }
      graph.updateNode(node.id, { componentId })
      // A copied layer's id carries the path used to find its overrides during sync.
      const owner = graph.closest(node.parentId, (parent) => parent.type === 'INSTANCE')
      if (owner && shape.shapeRef) {
        const scope = instanceScope({ id: copies.get(owner.id) ?? owner.id })
        const target = copyLayerId(graph, scope, graph.getNode(componentId))
        check(!targets.has(target), 'Duplicate component layer')
        targets.add(target)
        copies.set(node.id, target)
      }
      if (node.type === 'TEXT' && graph.getNode(componentId)?.text !== node.text)
        translated.push(node.id)
    }
    graph.renameNodes(copies)
    for (const id of translated) {
      recordInstanceOverride(graph, copies.get(id) ?? id, ['text', 'styleRuns'])
    }
  }
  return { graph, warnings }
}

if (import.meta.main) {
  const [source, out, allow, metrics] = process.argv.slice(2)
  check(
    source && out && (await stat(source)).size < 64 * 1024 * 1024,
    'Usage: bun mglabs/interchange.mjs source.fig new.penpot [--geometry-only], the reverse or source.sketch/source.xd new.fig'
  )
  await initCodec()
  const bytes = Uint8Array.from(await readFile(source))
  const exporting = source.endsWith('.fig') && out.endsWith('.penpot')
  let read = penpotImport
  if (source.endsWith('.xd')) read = xdImport
  if (source.endsWith('.sketch')) read = sketchImport
  check(exporting || (/\.(penpot|sketch|xd)$/.test(source) && out.endsWith('.fig')))
  let result
  if (metrics === '--measure-text' && read === xdImport) {
    const { measureXD } = await import('./xd-metrics.mjs')
    result = await measureXD((measure) => xdImport(bytes, measure))
  } else {
    check(!metrics, 'Unknown option')
    result = exporting ? penpotExport(await parseFigFile(bytes.buffer), 'Design') : read(bytes)
  }
  const issues = Object.fromEntries(
    Array.from(
      Map.groupBy(result.warnings, (w) => w.issue ?? 'other'),
      ([key, items]) => [key, items.length]
    )
  )
  const review = {
    inputSHA256: createHash('sha256').update(bytes).digest('hex'),
    issues,
    requiresReview: result.warnings.length > 0
  }
  const approval = createHash('sha256')
    .update(bytes)
    .update(JSON.stringify([source, out, metrics, review, result.warnings]))
    .digest('hex')
  process.stdout.write(
    String(
      JSON.stringify({
        approval,
        review,
        scope:
          'Geometry and solid fills. XD imports artboards, translated groups, simple shapes and editable text. Single-line XD metrics can use local Chromium fonts with --measure-text. Sketch supports local PNG and JPEG bitmaps. Penpot supports bundled libraries and local linked components, PNG/JPEG and basic text. Sketch supports nested local symbols, clipping masks and text overrides. Other features may be lost.',
        warnings: result.warnings
      })
    ) + '\n'
  )
  if (allow !== '--preview') {
    check(
      allow === '--geometry-only' || allow === '--accept=' + approval,
      'Review this conversion with --preview and use --accept=<approval> or explicitly allow --geometry-only'
    )
    const output = exporting ? result.bytes : await exportFigFile(result.graph)
    check((await readFile(source)).equals(bytes), 'Source changed during conversion')
    await writeFile(out, output, {
      flag: 'wx'
    })
  }
}

// Text attributes follow @sketch-hq/sketch-file-format-ts 6.5.0, StringAttribute.
export function sketchImport(input) {
  return readSketch(archive(input, true))
}
