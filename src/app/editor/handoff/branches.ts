import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import { field } from './measure'
const adjustmentSchema = v.pipe(v.number(), v.finite(), v.minValue(-1), v.maxValue(1))
const operationSchema = v.strictObject({
  parent: v.pipe(v.number(), v.integer(), v.minValue(0)),
  channel: v.picklist(['exposure', 'contrast', 'saturation', 'monochrome', 'reset']),
  amount: adjustmentSchema
})
const treeSchema = v.pipe(
  v.strictObject({
    input: v.strictObject({
      exposure: adjustmentSchema,
      contrast: adjustmentSchema,
      saturation: adjustmentSchema
    }),
    nodes: v.pipe(v.array(operationSchema), v.maxLength(20)),
    output: v.pipe(v.number(), v.integer(), v.minValue(0))
  }),
  v.check(
    (t) =>
      t.output <= t.nodes.length &&
      t.nodes.every((n, i) => n.parent <= i && (n.channel !== 'monochrome' || n.amount >= 0))
  )
)
export type Branches = v.InferOutput<typeof treeSchema>
export type Levels = Branches['input']
export function readBranches(node: SceneNode, video: boolean): Branches {
  const saved = field(node, video ? 'videoBranches' : 'photoBranches')
  const parsed = v.safeParse(
    v.pipe(v.string(), v.maxLength(4096), v.parseJson(), treeSchema),
    saved
  )
  const f = video ? undefined : node.fills[0]?.filters
  const input = {
    exposure: f?.exposure ?? 0,
    contrast: f?.contrast ?? 0,
    saturation: f?.saturation ?? 0
  }
  if (parsed.success) {
    const t = parsed.output
    const active = processor()(t)[t.output]
    if (
      video ||
      Object.entries(input).every(
        ([k, value]) => Math.abs(value - active[k as keyof Levels]) < 0.00001
      )
    )
      return t
  }
  return { input, nodes: [], output: 0 }
}
// A stable parent and the same operation reuse their output even if another branch changed.
function transform(input: Levels, op: Branches['nodes'][number], original: Levels): Levels {
  const { channel, amount } = op
  if (channel === 'reset') return { ...original }
  if (channel === 'monochrome') {
    if (amount < 0) throw new Error('Monochrome strength must be positive')
    return { ...input, saturation: input.saturation - (1 + input.saturation) * amount }
  }
  return { ...input, [channel]: Math.max(-1, Math.min(1, input[channel] + amount)) }
}
export function processor() {
  let previous: { key: string; value: Levels; parent?: Levels }[] = []
  return (tree: Branches) => {
    const { input, nodes } = v.parse(treeSchema, tree)
    const key = JSON.stringify(input)
    const results: typeof previous = [
      previous[0]?.key === key ? previous[0] : { key, value: input }
    ]
    for (const op of nodes) {
      const ancestor = results[op.parent].value
      const k = JSON.stringify(op)
      const cached = previous.at(results.length)
      if (cached?.parent === ancestor && cached.key === k) results.push(cached)
      else
        results.push({
          key: k,
          parent: ancestor,
          value: transform(ancestor, op, input)
        })
    }
    previous = results
    return results.map((r) => r.value)
  }
}
export function videoFilter(levels?: Levels) {
  if (!levels) return 'none'
  const values = v.parse(treeSchema, { input: levels, output: 0, nodes: [] }).input
  return (
    'brightness(' +
    2 ** values.exposure +
    ') contrast(' +
    (1 + values.contrast) +
    ') saturate(' +
    (1 + values.saturation) +
    ')'
  )
}
export function branchEntry(node: SceneNode, tree: Branches, video: boolean) {
  const key = video ? 'videoBranches' : 'photoBranches'
  const rest = node.pluginData.filter((d) => d.pluginId !== 'mglabs-handoff' || d.key !== key)
  return [
    ...rest,
    { pluginId: 'mglabs-handoff', key, value: JSON.stringify(v.parse(treeSchema, tree)) }
  ]
}
export function videoLevels(node: SceneNode) {
  if (!field(node, 'videoBranches')) return undefined
  const t = readBranches(node, true)
  return processor()(t)[t.output]
}
