import type { PrototypeAction, SceneGraph } from '@open-pencil/scene-graph'

/** Only a standalone increment can be disabled without dropping an unrelated action. */
export function counterId(actions: readonly PrototypeAction[]) {
  const [action] = actions
  if (actions.length !== 1 || action.kind !== 'SET_VARIABLE' || !action.variableId) return undefined
  const value = action.value
  if (
    !value ||
    typeof value !== 'object' ||
    !('operator' in value) ||
    value.operator !== 'add' ||
    value.operands.length !== 2
  )
    return undefined
  const [left, right] = value.operands
  if (
    left &&
    typeof left === 'object' &&
    'aliasId' in left &&
    left.aliasId === action.variableId &&
    typeof right === 'number' &&
    right > 0
  )
    return action.variableId
  return undefined
}

export function counters(graph: SceneGraph, page: string) {
  const found = new Map<string, { id: string; name: string; initial: number }>()
  const parent = graph.getNode(page)
  if (!parent) return []
  const pending = [...parent.childIds]
  const visited = new Set<string>()
  for (const id of pending) {
    if (visited.has(id)) continue
    visited.add(id)
    const layer = graph.getNode(id)
    if (!layer?.visible) continue
    for (const child of layer.childIds) pending.push(child)
    for (const rule of layer.prototypeRules) {
      const key = counterId(rule.actions)
      if (!key) continue
      const variable = graph.variables.get(key)
      if (!variable || variable.deleted) continue
      const initial = graph.resolveVariableForNode(id, key)
      if (typeof initial !== 'number' || !Number.isSafeInteger(initial)) continue
      const prev = found.get(key)
      if (!prev || initial > prev.initial) found.set(key, { id: key, name: variable.name, initial })
    }
  }
  return [...found.values()]
}
