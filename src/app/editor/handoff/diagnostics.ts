import { opaqueInteractionCount } from '@open-pencil/fig'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { prototypeActions } from '@open-pencil/scene-graph/transfer'
import { foldFormula } from '@open-pencil/scene-graph/variables'

import { externalLink } from './playback'
export type Issue = 'opaque' | 'variable' | 'mode' | 'target' | 'url' | 'formula'
export function diagnosePrototype(graph: SceneGraph, page: string) {
  const issues: { id: string; name: string; kind: Issue }[] = []
  const pending = graph.getChildren(page)
  const seen = new Set<string>()
  while (pending.length) {
    const n = pending.pop()
    if (!n) break
    if (seen.has(n.id)) continue
    seen.add(n.id)
    for (const child of graph.getChildren(n.id)) pending.push(child)
    const problems = layerIssues(graph, n)
    for (const kind of problems) issues.push({ id: n.id, name: n.name, kind })
  }
  return issues
}
function missingClick(graph: SceneGraph, n: SceneNode) {
  return n.prototypeClick && n.prototypeClick !== 'back' && !graph.getNode(n.prototypeClick)
}
function layerIssues(graph: SceneGraph, n: SceneNode) {
  const result = new Set<Issue>()
  if (opaqueInteractionCount(n)) result.add('opaque')
  if (missingClick(graph, n)) result.add('target')
  function reference(id: string) {
    const v = graph.variables.get(id)
    if (!v || v.deleted) result.add('variable')
    return undefined
  }
  for (const a of prototypeActions(n.prototypeRules)) {
    if (a.kind === 'SET_VARIABLE') reference(a.variableId ?? '')
    if (
      a.kind === 'SET_VARIABLE_MODE' &&
      !graph.variableCollections.get(a.collectionId ?? '')?.modes.some((m) => m.modeId === a.modeId)
    )
      result.add('mode')
    if (a.kind === 'URL' && !externalLink(a.url)) result.add('url')
    if (
      ['NAVIGATE', 'OVERLAY', 'SWAP', 'SWAP_STATE', 'SCROLL_TO'].includes(a.kind) &&
      !graph.getNode(a.target ?? '')
    )
      result.add('target')
    for (const expr of [a.value, ...(a.branches ?? []).map((b) => b.condition)]) {
      if (expr === undefined) continue
      try {
        foldFormula<undefined>(expr, {
          reference,
          literal: () => undefined,
          operation: () => undefined
        })
      } catch {
        result.add('formula')
      }
    }
  }
  return result
}

/** The menu must decide synchronously while the file picker still has user activation. */
export function copyWarning(graph: SceneGraph, language: string) {
  for (const node of graph.getAllNodes()) {
    if (!opaqueInteractionCount(node)) continue
    return language === 'ru'
      ? 'В макете есть неподдерживаемые действия. При переносе слоёв ссылки внутри этих действий могут вести к исходным объектам. Сохранить копию и проверить переходы?'
      : 'Some actions are unsupported. References inside transferred actions may still point to the original layers. Save a copy and check the links?'
  }
  return undefined
}
