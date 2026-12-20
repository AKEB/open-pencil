import { resolveEditorProfile, type createEditor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'

import { field } from './measure'
import { readTiming } from './timing'

type Editor = Pick<
  ReturnType<typeof createEditor>,
  'graph' | 'state' | 'updateNodeWithUndo' | 'undo'
>
type Rule = ReturnType<typeof readTiming>
function settings(rule: Rule) {
  if (rule.frames.length !== 2 || rule.frames[1].ms > 10000)
    throw new Error('A click uses one segment of up to ten seconds')
  const curve = rule.frames[0].easing
  const easingFunction = curve === 'smooth' ? [1 / 3, 0, 2 / 3, 1] : curve
  return {
    duration: rule.frames[1].ms,
    easing: Array.isArray(easingFunction) ? 'CUSTOM_CUBIC' : 'LINEAR',
    easingFunction: Array.isArray(easingFunction) ? easingFunction : undefined
  }
}
function follows(node: SceneNode, name: string) {
  const raw = field(node, 'transition-rule')
  const motion = node.prototypeMotion
  if (!motion || !raw) return false
  try {
    const rule = readTiming(raw)
    const expected = settings(rule)
    const points = expected.easingFunction
    return (
      rule.name === name &&
      motion.duration === expected.duration &&
      motion.easing === expected.easing &&
      (!points ||
        points.every((v, i) => Math.abs((motion.easingFunction?.[i] ?? Infinity) - v) < 1e-5))
    )
  } catch {
    return false
  }
}

export function bindTransitions(editor: Editor, id: string, rule: Rule, propagate: boolean) {
  const { graph, state } = editor
  const payload = JSON.stringify(readTiming(JSON.stringify(rule)))
  const timing = settings(rule)
  if (!resolveEditorProfile(state).edits) throw new Error('Read only')
  const nodes = graph
    .getChildren(state.currentPageId)
    .filter(
      (n) =>
        n.type === 'FRAME' &&
        n.visible &&
        !n.internalOnly &&
        !n.locked &&
        n.prototypeClick &&
        n.prototypeMotion &&
        n.prototypeMotion.motion !== 'INSTANT_TRANSITION' &&
        (n.id === id || (propagate && follows(n, rule.name)))
    )
  if (!nodes.some((n) => n.id === id)) throw new Error('Select an animated click transition')
  editor.undo.runBatch('Apply transition rule', () => {
    for (const node of nodes) {
      const pluginData = node.pluginData.filter(
        (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'transition-rule'
      )
      pluginData.push({ pluginId: 'mglabs-handoff', key: 'transition-rule', value: payload })
      if (node.prototypeMotion)
        editor.updateNodeWithUndo(node.id, {
          pluginData,
          prototypeMotion: { ...node.prototypeMotion, ...timing }
        })
    }
  })
  return nodes.length
}
