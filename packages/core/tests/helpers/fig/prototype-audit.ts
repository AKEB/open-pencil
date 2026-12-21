/** Run with bun and one fixture path per process. The source file is never opened for writing. */
import { createHash } from 'node:crypto'
import { basename } from 'node:path'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { SceneGraph } from '@open-pencil/scene-graph'

const fields = [
  'prototypeInteractions',
  'prototypeStartingPoint',
  'prototypeStartNodeID',
  'overlayPositionType',
  'overlayRelativePosition',
  'overlayBackgroundInteraction',
  'overlayBackgroundAppearance',
  'scrollBehavior',
  'transitionInfo',
  'annotations',
  'sectionStatusInfo',
  'variableModeBySetMap',
  'variableDataValues',
  'variableSetModes',
  'pluginData',
  'styleIdForFill',
  'styleIdForStrokeFill',
  'styleIdForGrid',
  'styleIdForText',
  'styleIdForEffect',
  'slideSpeakerNotes',
  'overlayBackgroundAppearanceType',
  'transitionDuration',
  'transitionType',
  'transitionEasing',
  'prototypeDevice',
  'overflowDirection'
]
function digest(data: string | Uint8Array) {
  return createHash('sha256').update(data).digest('hex')
}
function snapshot(bytes: ArrayBuffer, exchange = false) {
  const keys = exchange
    ? [
        ...fields,
        'name',
        'type',
        'parentIndex',
        'size',
        'transform',
        'textData',
        'fontName',
        'fontSize',
        'fillPaints',
        'strokePaints',
        'effects',
        'opacity',
        'visible',
        'componentPropertyDefinitions',
        'symbolData'
      ]
    : fields
  const { nodeChanges, images } = parseFigBuffer(bytes, undefined, {
    NodeChange: ['guid', ...keys]
  })
  const identities = new Map<string, { parent: string; signature: string }>()
  const ids = new Set<string>()
  const records = new Map<string, string>()
  let interactions = 0
  for (const node of nodeChanges) {
    if (!node.guid) continue
    const key = guidToString(node.guid)
    ids.add(key)
    if (exchange) {
      records.set(key + '/layer', key)
      if (node.name && node.parentIndex?.guid)
        identities.set(key, {
          parent: guidToString(node.parentIndex.guid),
          signature: digest(JSON.stringify([node.type, node.name]))
        })
    }
    for (const field of keys) {
      const value: unknown = Reflect.get(node, field)
      if (value === undefined) continue
      if (field === 'prototypeInteractions' && Array.isArray(value)) interactions += value.length
      records.set(key + '/' + field, digest(JSON.stringify(value)))
    }
  }
  for (const [name, data] of images) records.set('image/' + name, digest(data))
  return {
    keys,
    identities,
    ids,
    records,
    interactions,
    images: images.length,
    nodes: nodeChanges.length
  }
}
// Match by stable source GUID only. Renumbered layers are intentionally reported for review.
export function compareExchange(original: ArrayBuffer, returned: ArrayBuffer) {
  const before = snapshot(original, true),
    after = snapshot(returned, true)
  const missing: string[] = [],
    changed: string[] = [],
    added: string[] = []
  for (const [key, hash] of before.records) {
    if (!after.records.has(key)) missing.push(key)
    else if (after.records.get(key) !== hash) changed.push(key)
  }
  for (const key of after.records.keys()) if (!before.records.has(key)) added.push(key)
  // Only suggest unique siblings under the same parent. Never suppress raw differences.
  function unique(snapshotData: typeof before) {
    const map = new Map<string, string | null>()
    for (const [id, entry] of snapshotData.identities) {
      const signature = entry.parent + '/' + entry.signature
      map.set(signature, map.has(signature) ? null : id)
    }
    return map
  }
  const candidates = unique(after)
  const possibleReplacements = []
  for (const [sig, from] of unique(before)) {
    const to = candidates.get(sig)
    if (!from || !to || after.ids.has(from) || before.ids.has(to)) continue
    const changedFields = before.keys.filter(
      (field) => before.records.get(from + '/' + field) !== after.records.get(to + '/' + field)
    )
    possibleReplacements.push({ from, to, changedFields })
  }
  return {
    possibleReplacements,
    originalNodes: before.nodes,
    returnedNodes: after.nodes,
    missing,
    changed,
    added
  }
}
async function save(bytes: ArrayBuffer, pass: number) {
  const graph = await parseFigFile(bytes, { populate: 'first-page' })
  // Force an archive patch even when untouched saves normally return the original stream.
  graph.createNode('RECTANGLE', graph.getPages()[0].id, {
    name: 'Audit ' + pass,
    width: 10,
    height: 10
  })
  return (await exportFigFile(graph)).slice().buffer
}
export async function audit(bytes: ArrayBuffer) {
  const before = snapshot(bytes)
  const passes = []
  for (let pass = 1; pass <= 2; pass++) {
    bytes = await save(bytes, pass)
    const after = snapshot(bytes)
    const missing: string[] = [],
      changed: string[] = [],
      added: string[] = []
    for (const [key, hash] of before.records) {
      if (!after.records.has(key)) missing.push(key)
      else if (after.records.get(key) !== hash) changed.push(key)
    }
    for (const key of after.records.keys())
      if (
        !before.records.has(key) &&
        (!key.endsWith('/pluginData') || before.ids.has(key.split('/')[0]))
      )
        added.push(key)
    passes.push({ pass, missing, changed, added })
  }
  await parseFigFile(bytes, { populate: 'first-page' })
  return {
    nodes: before.nodes,
    fields: before.records.size,
    interactions: before.interactions,
    images: before.images,
    passes
  }
}
async function benchmark(bytes: ArrayBuffer) {
  const opens = []
  for (let i = 0; i < 5; i++) {
    Bun.gc(true)
    const input = bytes
    const start = performance.now()
    const graph = await parseFigFile(input, { populate: 'first-page' })
    if (!graph.getPages().length) throw new Error('No page')
    opens.push(Math.round(performance.now() - start))
  }
  return { opens, medianMs: opens.toSorted((a, b) => a - b)[2] }
}
async function synthetic(count: number, links: number) {
  const g = new SceneGraph()
  const p = g.getPages()[0].id
  const dest = g.createNode('FRAME', p)
  const root = g.createNode('FRAME', p)
  if (links > count - 2) g.updateNode(root.id, { prototypeClick: dest.id })
  if (links > count - 1) g.updateNode(dest.id, { prototypeClick: root.id })
  for (let i = 0; i < count - 2; i++)
    g.createNode('RECTANGLE', root.id, {
      x: i % 100,
      y: Math.floor(i / 100),
      prototypeClick: i < links ? dest.id : null
    })
  return (await exportFigFile(g)).slice().buffer
}
if (import.meta.main) {
  await initCodec()
  const [path, links] = process.argv.slice(2)
  if (path === '--compare') {
    const report = compareExchange(
      await Bun.file(links).arrayBuffer(),
      await Bun.file(process.argv[4]).arrayBuffer()
    )
    process.stdout.write(JSON.stringify(report) + '\n')
    process.exit(report.missing.length || report.changed.length || report.added.length ? 1 : 0)
  }
  const count = Number(path)
  const input = count ? await synthetic(count, Number(links)) : await Bun.file(path).arrayBuffer()
  const result = count ? undefined : await audit(input)
  Bun.gc(true)
  const performanceData = await benchmark(input)
  process.stdout.write(
    JSON.stringify({
      file: basename(path),
      links: links ? Number(links) : undefined,
      bytes: input.byteLength,
      ...result,
      ...performanceData,
      peakRSS: process.resourceUsage().maxRSS
    }) + '\n'
  )
  if (result?.passes.some((p) => p.missing.length || p.changed.length || p.added.length))
    process.exitCode = 1
}
