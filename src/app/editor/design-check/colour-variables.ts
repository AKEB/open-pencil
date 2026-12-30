import { isEqual } from 'es-toolkit'

import { resolveEditorProfile, type createEditor } from '@open-pencil/core'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { colorToHex } from '@open-pencil/scene-graph/color'
import {
  sharedStyleLayers,
  sharedStylePatch,
  sharedStyleRefKey,
  sharedStyleTypeForKind
} from '@open-pencil/scene-graph/shared-styles'

import { field } from '@/app/editor/handoff/measure'

function fillScope(n: SceneNode) {
  if (n.type === 'TEXT') return 'TEXT_FILL' as const
  return n.type === 'FRAME' ? ('FRAME_FILL' as const) : ('SHAPE_FILL' as const)
}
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
  variables: ReturnType<SceneGraph['getLiveVariables']>,
  color: SceneNode['fills'][number]['color']
) {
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
// A style may intentionally differ from its definition. Flag the link for review,
// never detach it or replace a local override as a side effect of scanning.
export function auditLinkedStyles(graph: SceneGraph, page: string) {
  const definitions = sharedStyleLayers(graph)
  const pending = graph.getChildren(page).toReversed()
  const seen = new Set<string>()
  const issues: { id: string; name: string; style: string; path: string; missing: boolean }[] = []
  while (pending.length && issues.length < 100) {
    const node = pending.pop()
    if (!node || !available(node) || seen.has(node.id)) continue
    seen.add(node.id)
    for (const child of graph.getChildren(node.id).toReversed()) pending.push(child)
    for (const kind of ['fill', 'stroke', 'text', 'effect', 'grid'] as const) {
      const path = sharedStyleRefKey(kind)
      const id = node[path]
      if (!id) continue
      const definition = definitions.get(id)
      const missing = !definition || definition.sharedStyleType !== sharedStyleTypeForKind(kind)
      if (!missing) {
        const patch = sharedStylePatch(graph, kind, node, id, definition)
        if (Object.entries(patch).every(([key, value]) => isEqual(Reflect.get(node, key), value)))
          continue
      }
      issues.push({
        id: node.id,
        name: node.name,
        path,
        style: missing ? id : definition.name,
        missing
      })
    }
  }
  return issues.slice(0, 100)
}
export function auditPalette(graph: SceneGraph, page: string, exceptions = false) {
  const published = graph.getLiveVariables().filter((v) => !v.hiddenFromPublishing)
  const variables = published.filter((v) => v.type === 'COLOR')
  const numeric = published.filter((v) => v.type === 'FLOAT' && v.scopes?.length)
  const pending = graph.getChildren(page).toReversed()
  const findings: {
    id: string
    name: string
    source: string
    target: string
    variableId: string
    variableName: string
    path: string
    key: string
  }[] = []
  const seen = new Set<string>()
  while (pending.length && (variables.length || numeric.length) && findings.length < 100) {
    const n = pending.pop()
    if (!n || !available(n) || seen.has(n.id)) continue
    seen.add(n.id)
    for (const child of graph.getChildren(n.id).toReversed()) pending.push(child)
    inspectColors(n)
    inspectNumbers(n)
  }
  function inspectColors(n: SceneNode) {
    for (const list of ['fills', 'strokes'] as const) {
      const paint = n[list][0]
      const path = list + '/0/color'
      if (
        n[list].length !== 1 ||
        paint.type !== 'SOLID' ||
        !paint.visible ||
        paint.color.a !== 1 ||
        n.boundVariables[path] ||
        (list === 'fills' ? n.fillStyleId : n.strokeStyleId)
      )
        continue
      const source = colorToHex(paint.color)
      const key = list === 'fills' ? 'palette-ignore' : 'stroke-ignore'
      if ((field(n, key) === source) !== exceptions) continue
      const options = variables.filter(
        (v) =>
          !v.scopes?.length ||
          v.scopes.includes('ALL_SCOPES') ||
          (list === 'strokes'
            ? v.scopes.includes('STROKE')
            : v.scopes.includes('ALL_FILLS') || v.scopes.includes(fillScope(n)))
      )
      const best = nearest(graph, n, options, paint.color)
      if (best && best.target !== source)
        findings.push({ id: n.id, name: n.name, source, ...best, path, key })
    }
  }
  function inspectNumbers(n: SceneNode) {
    for (const path of ['fontSize', 'width', 'height'] as const) {
      if (
        n.boundVariables[path] ||
        (path === 'fontSize'
          ? n.type !== 'TEXT' || n.textStyleId || n.styleRuns.length > 0
          : n.type === 'TEXT' || n.layoutMode !== 'NONE')
      )
        continue
      const current = n[path]
      const key = 'ignore-' + path
      const source = String(current)
      if ((field(n, key) === source) !== exceptions) continue
      let best
      let distance = Infinity
      for (const variable of numeric) {
        if (!variable.scopes?.includes(path === 'fontSize' ? 'FONT_SIZE' : 'WIDTH_HEIGHT')) continue
        const target = graph.resolveNumberVariableForNode(n.id, variable.id)
        if (
          target === undefined ||
          target <= 0 ||
          !Number.isFinite(target) ||
          Math.abs(target - current) >= distance
        )
          continue
        distance = Math.abs(target - current)
        best = { target: String(target), variableId: variable.id, variableName: variable.name }
      }
      if (best && distance > 0)
        findings.push({ id: n.id, name: n.name, source, ...best, path, key })
    }
  }
  return findings.slice(0, 100)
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
    (i) => i.id === item.id && i.path === item.path
  )
  if (
    !current ||
    current.source !== item.source ||
    current.variableId !== item.variableId ||
    current.target !== item.target
  )
    return false
  if (action === 'bind') editor.bindVariable(item.id, item.path, item.variableId)
  else {
    const pluginData = node.pluginData.filter(
      (p) => p.pluginId !== 'mglabs-handoff' || p.key !== item.key
    )
    if (action === 'ignore')
      pluginData.push({ pluginId: 'mglabs-handoff', key: item.key, value: item.source })
    editor.updateNodeWithUndo(node.id, { pluginData }, 'Update colour exception')
  }
  return true
}
