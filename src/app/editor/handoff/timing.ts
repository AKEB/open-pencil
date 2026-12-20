import * as v from 'valibot'

import { resolveEditorProfile, type createEditor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import { field } from './measure'
import { saveTimeline, timeline, parseTrack, type MotionKey } from './timeline'

const pointSchema = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
const timingSchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(60)),
  frames: v.pipe(
    v.array(
      v.strictObject({
        ms: v.number(),
        easing: v.optional(
          v.union([
            v.picklist(['linear', 'smooth']),
            v.strictTuple([pointSchema, pointSchema, pointSchema, pointSchema])
          ])
        )
      })
    ),
    v.maxLength(100)
  )
})
type Timing = v.InferOutput<typeof timingSchema>
export function readTiming(payload: string) {
  const rule = v.parse(v.pipe(v.string(), v.maxLength(20000), v.parseJson(), timingSchema), payload)
  parseTrack(JSON.stringify(rule.frames.map((f) => ({ ...f, x: 0, y: 0, opacity: 1 }))))
  return rule
}
export function timingPayload(name: string, keys: MotionKey[]) {
  return JSON.stringify(
    readTiming(JSON.stringify({ name, frames: keys.map(({ ms, easing }) => ({ ms, easing })) }))
  )
}
export function linkedTiming(node: SceneNode) {
  const payload = field(node, 'timing')
  if (!payload) return undefined
  try {
    return readTiming(payload)
  } catch {
    return undefined
  }
}
type Editor = Pick<
  ReturnType<typeof createEditor>,
  'graph' | 'state' | 'updateNodeWithUndo' | 'undo'
>
/** Propagate only to explicit bindings with unmodified timing. Position and alpha stay local. */
export function applyTiming(
  editor: Editor,
  id: string,
  draft: MotionKey[],
  rule: Timing,
  propagate: boolean
) {
  const { graph, state } = editor
  const payload = JSON.stringify(readTiming(JSON.stringify(rule)))
  const page = state.currentPageId
  const target = graph.getNode(id)
  function eligible(n: SceneNode) {
    return n.parentId === page && !n.locked && n.visible && !n.internalOnly && n.type === 'FRAME'
  }
  if (!resolveEditorProfile(state).edits || !target || !eligible(target))
    throw new Error('Select an editable top-level frame')
  const updates: { id: string; pluginData: SceneNode['pluginData'] }[] = []
  for (const node of graph.getChildren(page)) {
    if (!eligible(node)) continue
    const keys = node.id === id ? draft : timeline(node)
    if (node.id !== id) {
      if (
        !propagate ||
        !keys ||
        linkedTiming(node)?.name !== rule.name ||
        field(node, 'timing') !== timingPayload(rule.name, keys)
      )
        continue
    }
    if (keys?.length !== rule.frames.length) throw new Error('Keyframe count mismatch')
    const next = keys.map(({ x, y, opacity }, i) => ({ x, y, opacity, ...rule.frames[i] }))
    const pluginData = saveTimeline(node, next).filter(
      (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'timing'
    )
    pluginData.push({ pluginId: 'mglabs-handoff', key: 'timing', value: payload })
    updates.push({ id: node.id, pluginData })
  }
  editor.undo.runBatch('Apply timing rule', () => {
    for (const change of updates)
      editor.updateNodeWithUndo(change.id, { pluginData: change.pluginData })
  })
  return updates.length
}
