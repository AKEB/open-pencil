import { reconcileVariableLayouts } from '@open-pencil/core'
import { findPageId } from '@open-pencil/core/io'
import type { PrototypeAction, SceneGraph, VariableFormulaNode } from '@open-pencil/scene-graph'
import {
  evaluateVariableFormula,
  formulaValueType,
  formulaTypeOf
} from '@open-pencil/scene-graph/variables'

/** Execute against the player copy only. Yield navigation in sequence with assignments. */
export function* executeLogic(
  g: SceneGraph,
  source: string,
  actions: PrototypeAction[],
  changed: () => void,
  depth = 0,
  budget = { remaining: 100 }
): Generator<PrototypeAction> {
  if (depth > 12) throw Error('Too many nested conditions')
  function evaluate(value: VariableFormulaNode | undefined) {
    if (value === undefined) throw Error('Missing expression')
    return evaluateVariableFormula(value, (id) =>
      g.variables.get(id)?.deleted ? undefined : g.resolveVariableForNode(source, id)
    )
  }
  for (const a of actions) {
    if (--budget.remaining < 0) throw new RangeError('Action limit')
    if (a.kind === 'CONDITIONAL') {
      if (!a.branches?.length) throw Error('Missing condition')
      for (const [i, b] of a.branches.entries()) {
        if (b.condition === undefined && (i === 0 || i !== a.branches.length - 1))
          throw Error('Missing condition')
        const ok = b.condition === undefined ? true : evaluate(b.condition)
        if (typeof ok !== 'boolean') throw Error('Expected a boolean')
        if (ok) {
          yield* executeLogic(g, source, b.actions, changed, depth + 1, budget)
          break
        }
      }
    } else if (a.kind === 'SET_VARIABLE') {
      const variable = g.variables.get(a.variableId ?? '')
      if (!variable || variable.deleted) throw Error('Missing variable')
      const result = evaluate(a.value)
      if (formulaValueType(result) !== formulaTypeOf(variable.type))
        throw Error('Wrong variable type')
      const mode = g.getNodeVariableModeId(source, variable.collectionId)
      if (!mode) throw Error('Missing mode')
      g.variables.set(variable.id, {
        ...variable,
        valuesByMode: { ...variable.valuesByMode, [mode]: result }
      })
      reconcileVariableLayouts(g, { variables: [variable.id] })
      changed()
    } else if (a.kind === 'SET_VARIABLE_MODE') {
      const collection = g.variableCollections.get(a.collectionId ?? '')
      if (!collection || !a.modeId || !collection.modes.some((m) => m.modeId === a.modeId))
        throw Error('Missing mode')
      const page = g.getNode(findPageId(g, source) ?? '')
      if (!page) throw Error('Missing page')
      page.variableModes = { ...page.variableModes, [collection.id]: a.modeId }
      reconcileVariableLayouts(g, { subtrees: [page.id] })
      changed()
    } else yield a
  }
}
