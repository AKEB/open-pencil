import type { PrototypeAction, SceneNode } from '../types'
import { mapFormulaReferences } from '../variables/formula/tree'
import type { VariableTransferReferences } from './variables'

export function* prototypeActions(
  rules: SceneNode['prototypeRules'] | undefined
): Generator<PrototypeAction> {
  for (const rule of rules ?? [])
    for (const a of rule.actions) {
      yield a
      if (a.branches)
        yield* prototypeActions(a.branches.map((b) => ({ trigger: '', actions: b.actions })))
    }
}
export function prototypeVariables(node: SceneNode) {
  const ids = new Set<string>()
  function collect(id: string) {
    ids.add(id)
    return id
  }
  for (const action of prototypeActions(node.prototypeRules)) {
    if (action.variableId) collect(action.variableId)
    if (action.value !== undefined) mapFormulaReferences(action.value, collect)
    for (const branch of action.branches ?? [])
      if (branch.condition !== undefined) mapFormulaReferences(branch.condition, collect)
  }
  return [...ids]
}
export function mapActionVariables(a: PrototypeAction, refs: VariableTransferReferences) {
  const mapped = (id: string) => refs.variables.get(id) ?? ''
  if (a.variableId) a.variableId = mapped(a.variableId)
  if (a.collectionId) a.collectionId = refs.collections.get(a.collectionId) ?? ''
  if (a.modeId) a.modeId = refs.modes.get(a.modeId) ?? ''
  if (a.value !== undefined) a.value = mapFormulaReferences(a.value, mapped)
  for (const b of a.branches ?? [])
    if (b.condition !== undefined) b.condition = mapFormulaReferences(b.condition, mapped)
}
