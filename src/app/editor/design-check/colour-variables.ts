import { resolveEditorProfile, type createEditor } from '@open-pencil/core'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex } from '@open-pencil/scene-graph/color'

import { field } from '@/app/editor/handoff/measure'

function available(n: SceneNode) {
  return (
    n.visible &&
    !n.locked &&
    !n.internalOnly &&
    !['INSTANCE', 'COMPONENT', 'COMPONENT_SET'].includes(n.type)
  )
}
function nearest(
  graph: SceneGraph,
  node: SceneNode,
  variables: ReturnType<SceneGraph['getLiveVariables']>
) {
  const color = node.fills[0].color
  let distance = Infinity
  let best
  for (const variable of variables) {
    const value = graph.resolveColorVariableForNode(node.id, variable.id)
    if (value?.a !== 1) continue
    const delta = (value.r - color.r) ** 2 + (value.g - color.g) ** 2 + (value.b - color.b) ** 2
    if (delta < distance) {
      distance = delta
      best = { variableId: variable.id, variableName: variable.name, target: colorToHex(value) }
    }
  }
  return best
}
export function auditPalette(graph: SceneGraph, page: string, exceptions = false) {
  const variables = graph
    .getLiveVariables()
    .filter((v) => v.type === 'COLOR' && !v.hiddenFromPublishing)
  const pending = graph.getChildren(page).toReversed()
  const findings = []
  const seen = new Set<string>()
  while (pending.length && variables.length) {
    const n = pending.pop()
    if (!n || !available(n) || seen.has(n.id)) continue
    seen.add(n.id)
    for (const child of graph.getChildren(n.id).toReversed()) pending.push(child)
    const paint = n.fills[0]
    if (
      n.fills.length !== 1 ||
      paint.type !== 'SOLID' ||
      !paint.visible ||
      paint.color.a !== 1 ||
      n.boundVariables['fills/0/color'] ||
      n.fillStyleId
    )
      continue
    const source = colorToHex(paint.color)
    const ignored = field(n, 'palette-ignore') === source
    if (ignored !== exceptions) continue
    const best = nearest(graph, n, variables)
    if (!best || best.target === source) continue
    findings.push({ id: n.id, name: n.name, source, ...best })
    if (findings.length === 100) break
  }
  return findings
}
type Editor = Pick<
  ReturnType<typeof createEditor>,
  'state' | 'graph' | 'updateNodeWithUndo' | 'bindVariable'
>
type Finding = ReturnType<typeof auditPalette>[number]
export function resolveFinding(
  editor: Editor,
  item: Finding,
  action: 'ignore' | 'bind' | 'restore'
) {
  const { graph, state } = editor
  const node = graph.getNode(item.id)
  if (!node || !resolveEditorProfile(state).edits) return false
  const current = auditPalette(graph, state.currentPageId, action === 'restore').find(
    (i) => i.id === item.id
  )
  if (
    !current ||
    current.source !== item.source ||
    current.variableId !== item.variableId ||
    current.target !== item.target
  )
    return false
  if (action === 'bind') editor.bindVariable(item.id, 'fills/0/color', item.variableId)
  else {
    const pluginData = node.pluginData.filter(
      (p) => p.pluginId !== 'mglabs-handoff' || p.key !== 'palette-ignore'
    )
    if (action === 'ignore')
      pluginData.push({ pluginId: 'mglabs-handoff', key: 'palette-ignore', value: item.source })
    editor.updateNodeWithUndo(node.id, { pluginData }, 'Update colour exception')
  }
  return true
}
