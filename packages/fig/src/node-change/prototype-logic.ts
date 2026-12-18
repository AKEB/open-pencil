import * as v from 'valibot'

import type { VariableDataEntry } from '@open-pencil/kiwi/fig/codec'
import { guidToString, UNSET_GUID } from '@open-pencil/kiwi/fig/guid'
import type { PrototypeAction, VariableFormulaNode } from '@open-pencil/scene-graph'
import {
  foldFormula,
  formulaArity,
  formulaTypeOf,
  formulaValueType,
  inferFormulaType,
  MAX_FORMULA_DEPTH
} from '@open-pencil/scene-graph/variables'

import type { SceneNodeToKiwiContext } from './export/context'
import { variableAlias } from './variable/bindings'
import { figmaFormulaFunction, formulaOperatorOfFigmaFunction } from './variable/formula'

const guid = v.object({ sessionID: v.number(), localID: v.number() })
const reference = v.object({ guid })
const color = v.object({ r: v.number(), g: v.number(), b: v.number(), a: v.number() })
const expression = v.object({
  value: v.object({
    boolValue: v.optional(v.boolean()),
    textValue: v.optional(v.string()),
    floatValue: v.optional(v.number()),
    colorValue: v.optional(color),
    alias: v.optional(reference),
    expressionValue: v.optional(
      v.object({ expressionFunction: v.string(), expressionArguments: v.array(v.unknown()) })
    )
  })
})
function readExpression(raw: unknown, depth = 0): VariableFormulaNode {
  if (depth > MAX_FORMULA_DEPTH) throw Error('Too deeply nested')
  const { value: a } = v.parse(expression, raw)
  if (a.alias) return { aliasId: guidToString(a.alias.guid) }
  if (a.expressionValue) {
    const operator = formulaOperatorOfFigmaFunction(a.expressionValue.expressionFunction)
    if (operator && formulaArity(operator) === a.expressionValue.expressionArguments.length)
      return {
        operator,
        operands: a.expressionValue.expressionArguments.map((x) => readExpression(x, depth + 1))
      }
    throw Error('Unsupported operator')
  }
  const literal = a.boolValue ?? a.textValue ?? a.floatValue ?? a.colorValue
  if (literal === undefined) throw Error('Unsupported literal')
  return literal
}

function writeExpression(c: SceneNodeToKiwiContext, node: VariableFormulaNode): VariableDataEntry {
  const type = (id: string) => formulaTypeOf(c.graph.variables.get(id)?.type)
  return foldFormula<VariableDataEntry>(node, {
    literal(value) {
      const dataType = formulaValueType(value)
      return {
        dataType,
        resolvedDataType: dataType,
        value:
          typeof value === 'boolean'
            ? { boolValue: value }
            : typeof value === 'string'
              ? { textValue: value }
              : typeof value === 'number'
                ? { floatValue: value }
                : { colorValue: value }
      }
    },
    reference(id) {
      return {
        dataType: 'ALIAS',
        resolvedDataType: type(id),
        value: {
          alias: type(id) ? variableAlias(c.graph, id, c.varIdToGuid) : { guid: UNSET_GUID }
        }
      }
    },
    operation: (op, args) => ({
      dataType: 'EXPRESSION',
      resolvedDataType: inferFormulaType(op, type),
      value: {
        expressionValue: {
          expressionFunction: figmaFormulaFunction(op.operator),
          expressionArguments: args
        }
      }
    })
  })
}
export const actionSchema = v.looseObject({
  connectionType: v.picklist([
    'BACK',
    'CLOSE',
    'URL',
    'INTERNAL_NODE',
    'SET_VARIABLE',
    'SET_VARIABLE_MODE',
    'CONDITIONAL'
  ]),
  navigationType: v.optional(
    v.picklist(['OVERLAY', 'SWAP', 'SWAP_STATE', 'SCROLL_TO', 'NAVIGATE'])
  ),
  transitionNodeID: v.optional(guid),
  connectionURL: v.optional(v.string())
})
type Raw = v.InferOutput<typeof actionSchema>
const branches = v.array(
  v.looseObject({ condition: v.optional(v.unknown()), actions: v.array(actionSchema) })
)
export function readLogic(
  a: Raw,
  read: (a: Raw, index: number) => PrototypeAction
): PrototypeAction | undefined {
  const kind = a.connectionType
  if (kind === 'SET_VARIABLE') {
    const target = v.parse(
      reference,
      a.targetVariableID
        ? { guid: a.targetVariableID }
        : v.parse(v.object({ id: reference }), a.targetVariable).id
    )
    return {
      kind,
      variableId: guidToString(target.guid),
      value: readExpression(a.targetVariableData ?? { value: a.targetVariableValue })
    }
  }
  if (kind === 'SET_VARIABLE_MODE')
    return {
      kind,
      collectionId: guidToString(v.parse(reference, a.targetVariableSetID).guid),
      modeId: guidToString(v.parse(guid, a.targetVariableModeID))
    }
  if (kind === 'CONDITIONAL') {
    const items = v.parse(branches, a.conditionalActions)
    if (!items.length || items.some((b, i) => b.condition === undefined && i !== items.length - 1))
      throw Error('Unsupported conditional')
    return {
      kind,
      branches: items.map((b, sourceIndex) => ({
        sourceIndex,
        ...(b.condition !== undefined ? { condition: readExpression(b.condition) } : {}),
        actions: b.actions.map(read)
      }))
    }
  }
}
export function writeLogic(
  c: SceneNodeToKiwiContext,
  a: PrototypeAction,
  write: (a: PrototypeAction, prior?: Raw) => Record<string, unknown>,
  prior?: Raw
): Record<string, unknown> | undefined {
  const connectionType = a.kind
  const old = prior?.connectionType === connectionType ? prior : undefined
  if (a.kind === 'SET_VARIABLE') {
    const id = c.varIdToGuid?.get(a.variableId ?? '') ?? UNSET_GUID
    if (a.value === undefined) throw Error('Missing variable')
    const targetVariableID = { guid: id }
    const data = writeExpression(c, a.value)
    return {
      ...old,
      connectionType,
      targetVariableID: id,
      targetVariable: { id: targetVariableID },
      targetVariableData: data,
      targetVariableValue: data.value
    }
  }
  if (a.kind === 'SET_VARIABLE_MODE') {
    const id = c.varIdToGuid?.get(a.collectionId ?? '') ?? UNSET_GUID
    const mode = c.modeIdToGuid?.get(a.modeId ?? '') ?? UNSET_GUID

    return { ...old, connectionType, targetVariableSetID: { guid: id }, targetVariableModeID: mode }
  }
  if (a.kind === 'CONDITIONAL') {
    const saved = v.safeParse(branches, old?.conditionalActions)
    return {
      ...old,
      connectionType,
      conditionalActions: a.branches?.map((b) => {
        const original =
          saved.success && b.sourceIndex !== undefined ? saved.output[b.sourceIndex] : undefined
        const condition =
          b.condition === undefined
            ? undefined
            : original?.condition !== undefined &&
                JSON.stringify(readExpression(original.condition)) === JSON.stringify(b.condition)
              ? original.condition
              : writeExpression(c, b.condition)
        return {
          ...original,
          condition,
          actions: b.actions.map((child) =>
            write(
              child,
              child.sourceIndex === undefined ? undefined : original?.actions[child.sourceIndex]
            )
          )
        }
      })
    }
  }
}
