import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { inspectProperties } from './inspect'

const noteSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    text: v.pipe(v.string(), v.maxLength(4000)),
    category: v.string(),
    offset: v.optional(v.object({ x: v.number(), y: v.number() })),
    pins: v.pipe(v.array(v.string()), v.maxLength(32))
  })
)
const categorySchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    name: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
    color: v.pipe(v.string(), v.regex(/^#[0-9a-f]{6}$/i))
  })
)
export type Note = v.InferOutput<typeof noteSchema>
const nativeSchema = v.object({
  offset: v.optional(v.object({ x: v.number(), y: v.number() })),
  categoryId: v.optional(v.object({ sessionID: v.number(), localID: v.number() })),
  label: v.optional(v.string()),
  labelV2: v.optional(v.string()),
  properties: v.optional(v.array(v.object({ type: v.string() })))
})
const propertyNames = new Map([
  ['WIDTH', 'geometry/width'],
  ['HEIGHT', 'geometry/height'],
  ['OPACITY', 'geometry/opacity'],
  ['CORNER_RADIUS', 'geometry/border-radius'],
  ['STACK_SPACING', 'layout/gap'],
  ['STACK_PADDING', 'layout/padding'],
  ...['FONT_FAMILY', 'FONT_WEIGHT', 'FONT_STYLE', 'FONT_SIZE', 'LINE_HEIGHT', 'LETTER_SPACING'].map(
    (key): [string, string] => [key, 'text/' + key.toLowerCase().replaceAll('_', '-')]
  )
])

export function categories(graph: SceneGraph) {
  const result = new Map<string, v.InferOutput<typeof categorySchema>>()
  for (const entry of graph.getNode(graph.rootId)?.pluginData ?? []) {
    if (entry.pluginId !== 'mglabs-handoff' || !entry.key.startsWith('category:')) continue
    const parsed = v.safeParse(categorySchema, entry.value)
    if (parsed.success) result.set(entry.key.slice(9), parsed.output)
  }
  return result
}
export function notes(node: SceneNode) {
  const result = new Map<string, Note>()
  for (const entry of node.pluginData) {
    if (entry.pluginId !== 'mglabs-handoff' || !entry.key.startsWith('note:')) continue
    const parsed = v.safeParse(noteSchema, entry.value)
    if (parsed.success) result.set(entry.key, parsed.output)
  }
  // Keep native records intact, including unsupported properties and rich labels.
  const raw = node.source.fig.rawNodeFields.annotations
  if (Array.isArray(raw))
    raw.forEach((item, i) => {
      const parsed = v.safeParse(nativeSchema, item)
      if (!parsed.success) return
      const { label, labelV2, properties, offset, categoryId } = parsed.output
      const text = labelV2 || label || ''
      const pins = properties?.map((p) => propertyNames.get(p.type) ?? 'fig/' + p.type) ?? []
      if (text || pins.length)
        result.set('fig:' + i, {
          text,
          pins,
          ...(offset ? { offset } : {}),
          category: categoryId ? 'fig:' + categoryId.sessionID + ':' + categoryId.localID : ''
        })
    })
  return result
}
export function liveProperties(graph: SceneGraph, node: SceneNode) {
  const result = new Map<string, string>()
  for (const section of inspectProperties(graph, node).sections) {
    for (const row of section.properties) {
      const base = section.id + '/' + row.key
      let key = base
      let count = 1
      while (result.has(key)) key = base + ' #' + ++count
      result.set(key, row.value + (row.detail ? ' · ' + row.detail : ''))
    }
  }
  return result
}
