import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { IDENTITY_GRADIENT_TRANSFORM } from '@open-pencil/scene-graph/gradient'
import { shaderOfPaint } from '@open-pencil/scene-graph/shaders'

import { field } from './measure'
const valueSchema = v.pipe(v.number(), v.finite(), v.minValue(-1), v.maxValue(1))
const adjustmentsSchema = v.strictObject({
  exposure: valueSchema,
  contrast: valueSchema,
  saturation: valueSchema
})
const recipeSchema = v.strictObject({
  base: adjustmentsSchema,
  steps: v.pipe(
    v.array(
      v.strictObject({
        channel: v.picklist(['exposure', 'contrast', 'saturation']),
        amount: valueSchema,
        enabled: v.boolean()
      })
    ),
    v.maxLength(20)
  )
})
export type Recipe = v.InferOutput<typeof recipeSchema>
export function recipe(raw: string) {
  return v.parse(v.pipe(v.string(), v.maxLength(4096), v.parseJson(), recipeSchema), raw)
}
export function photoSettings(input: Recipe) {
  const values = { ...input.base }
  for (const { channel, amount, enabled } of input.steps) {
    if (enabled) values[channel] = Math.max(-1, Math.min(1, values[channel] + amount))
  }
  return values
}
export function storedRecipe(node: SceneNode): Recipe | undefined {
  const raw = field(node, 'photoRecipe')
  if (!raw) return undefined
  const parsed = v.safeParse(
    v.pipe(v.string(), v.maxLength(4096), v.parseJson(), recipeSchema),
    raw
  )
  if (!parsed.success) return undefined
  const settings = photoSettings(parsed.output)
  const filters = node.fills[0]?.filters
  if (
    (['contrast', 'exposure', 'saturation'] as const).every(
      (key) => Math.abs((filters?.[key] ?? 0) - settings[key]) < 0.00001
    )
  )
    return parsed.output
  return undefined
}
const hexSchema = v.pipe(v.string(), v.regex(/^#[0-9a-f]{6}$/i))
const solidSchema = v.strictObject({ hex: hexSchema, end: v.optional(hexSchema) })
const presetSchema = v.union([adjustmentsSchema, solidSchema])
export function validatedPreset(json: string) {
  return JSON.stringify(
    v.parse(v.pipe(v.string(), v.maxLength(2048), v.parseJson(), presetSchema), json)
  )
}
function usable(graph: SceneGraph, page: string, n: SceneNode) {
  let parent: SceneNode | undefined = n
  let depth = 0
  while (parent && parent.id !== page) {
    if (
      parent.type === 'INSTANCE' ||
      parent.locked ||
      parent.internalOnly ||
      !parent.visible ||
      parent.opacity === 0 ||
      ++depth > 128
    )
      return false
    parent = graph.getNode(parent.parentId ?? '') ?? undefined
  }
  return parent?.id === page
}
export function paintKind(graph: SceneGraph, page: string, id: string) {
  const n = graph.getNode(id)
  if (
    !n ||
    !usable(graph, page, n) ||
    n.fills.length !== 1 ||
    !n.fills[0].visible ||
    n.fills[0].opacity === 0
  )
    return undefined
  if (!['FRAME', 'RECTANGLE', 'ELLIPSE', 'VECTOR', 'STAR', 'POLYGON'].includes(n.type))
    return undefined
  const fill = n.fills[0]
  if (shaderOfPaint(n, fill)) return undefined
  if (fill.type === 'IMAGE' && fill.imageHash) return 'photo'
  if (fill.type === 'SOLID' && !n.fillStyleId && !Object.keys(n.boundVariables).length)
    return 'color'
  return undefined
}
export function sameMaterial(graph: SceneGraph, page: string, id: string) {
  const n = graph.getNode(id),
    kind = paintKind(graph, page, id)
  if (!n || !kind) return []
  const matches: string[] = []
  for (const other of graph.getAllNodes()) {
    if (other.fills.length !== 1 || other.id === id) continue
    const a = n.fills[0],
      b = other.fills[0]
    if (a.type !== b.type) continue
    if (
      kind === 'photo'
        ? a.imageHash !== b.imageHash
        : Math.hypot(a.color.r - b.color.r, a.color.g - b.color.g, a.color.b - b.color.b) > 0.05
    )
      continue
    if (paintKind(graph, page, other.id) === kind) matches.push(other.id)
    if (matches.length >= 50) break
  }
  return matches
}
export function retouch(graph: SceneGraph, page: string, id: string, json: string) {
  const n = graph.getNode(id),
    kind = paintKind(graph, page, id)
  const data = v.parse(
    v.pipe(v.string(), v.maxLength(4096), v.parseJson(), v.union([presetSchema, recipeSchema])),
    json
  )
  const change = 'steps' in data ? photoSettings(data) : data
  if (!n || !kind || 'hex' in change !== (kind === 'color')) throw new Error('Incompatible paint')
  const fill = n.fills[0]
  const old = field(n, 'adjustments')
  const history = old
    ? v.safeParse(v.pipe(v.string(), v.maxLength(12000), v.parseJson(), v.array(presetSchema)), old)
    : undefined
  const steps = history?.success ? history.output.slice(-19) : []
  const pluginData = n.pluginData.filter(
    (p) => p.pluginId !== 'mglabs-handoff' || (p.key !== 'adjustments' && p.key !== 'photoRecipe')
  )
  if ('steps' in data)
    pluginData.push({ pluginId: 'mglabs-handoff', key: 'photoRecipe', value: JSON.stringify(data) })
  pluginData.push({
    pluginId: 'mglabs-handoff',
    key: 'adjustments',
    value: JSON.stringify([...steps, change])
  })
  if ('hex' in change) {
    const channel = (hex: string, offset: number) =>
      Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    const color = (hex: string) => ({
      r: channel(hex, 1),
      g: channel(hex, 3),
      b: channel(hex, 5),
      a: fill.color.a
    })
    const begin = color(change.hex)
    if (change.end)
      return {
        fills: [
          {
            ...fill,
            type: 'GRADIENT_LINEAR' as const,
            color: begin,
            gradientTransform: IDENTITY_GRADIENT_TRANSFORM,
            gradientStops: [
              { position: 0, color: begin },
              { position: 1, color: color(change.end) }
            ]
          }
        ],
        pluginData
      }
    return { fills: [{ ...fill, color: begin }], pluginData }
  }
  return { fills: [{ ...fill, filters: { ...fill.filters, ...change } }], pluginData }
}

// Similar shades can be found interactively. A bulk change requires an exact match.
export function paintBatch(graph: SceneGraph, page: string, id: string, json: string) {
  const first = retouch(graph, page, id, json)
  const fill = graph.getNode(id)?.fills[0]
  const result = [{ id, patch: first }]
  if (!fill) return result
  for (const other of sameMaterial(graph, page, id)) {
    const b = graph.getNode(other)?.fills[0]
    if (!b || b.opacity !== fill.opacity) continue
    if (fill.type === 'IMAGE') {
      if (JSON.stringify(fill.filters) !== JSON.stringify(b.filters)) continue
    } else if (
      ['r', 'g', 'b', 'a'].some(
        (k) => fill.color[k as keyof typeof fill.color] !== b.color[k as keyof typeof b.color]
      )
    )
      continue
    result.push({ id: other, patch: retouch(graph, page, other, json) })
  }
  return result
}
