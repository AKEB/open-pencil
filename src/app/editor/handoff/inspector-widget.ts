import * as v from 'valibot'

import { widgetSchema } from '@open-pencil/cloud/contract'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { inspectProperties } from './inspect'

export const dimensions = JSON.stringify({
  version: 1,
  permission: 'inspect.selection',
  fields: ['width', 'height', 'gap', 'padding', 'border-radius']
})
/** The manifest selects known properties. No scripts, templates, navigation, or graph references. */
export function inspectWidget(graph: SceneGraph, node: SceneNode, manifest: string) {
  const { fields, program, checks = [] } = v.parse(widgetSchema, manifest)
  const rows = new Map(inspectProperties(graph, node).rows.map(([k, value]) => [k, value]))
  const result: { key: string; value: string | null }[] = [...new Set(fields)].map((key) => ({
    key,
    value: rows.get(key) ?? null
  }))
  if (program) result.push({ key: program.label, value: calculate(program.operations, result) })
  for (const check of checks) {
    const value = Number(calculate([check.field], result))
    const passed =
      check.comparison === 'minimum'
        ? value >= check.threshold
        : (check.comparison === 'maximum'
          ? value <= check.threshold
          : value === check.threshold)
    result.push({ key: check.label, value: passed ? 'PASS' : 'FAIL' })
  }
  return {
    version: 1,
    layer: node.name,
    fields: result
  }
}
export function parseWidget(json: string) {
  return JSON.stringify(v.parse(widgetSchema, json), null, 2)
}

export function widgetFields(json: string) {
  const { fields, checks = [] } = v.parse(widgetSchema, json)
  return [
    ...fields,
    ...checks.map((rule) => [rule.field, rule.comparison, rule.threshold].join(' '))
  ].join(', ')
}

// Bounded stack interpreter. Programs see only the declared values, never a graph or host API.
function calculate(program: (string | number)[], fields: { key: string; value: string | null }[]) {
  const stack: number[] = []
  function take() {
    const value = stack.pop()
    if (value === undefined) throw new Error('Missing operand')
    return value
  }
  for (const op of program) {
    if (typeof op === 'number') stack.push(op)
    else if (op === 'round') stack.push(Math.round(take()))
    else if (['add', 'subtract', 'multiply', 'divide'].includes(op)) {
      const b = take(),
        a = take()
      if (op === 'add') stack.push(a + b)
      else if (op === 'subtract') stack.push(a - b)
      else if (op === 'multiply') stack.push(a * b)
      else stack.push(a / b)
    } else {
      const raw = fields.find((f) => f.key === op)?.value
      if (!raw || !/^[-+]?[0-9]+(?:[.][0-9]+)?(?:px)?$/.test(raw))
        throw new Error('Missing or undeclared measurement')
      stack.push(Number.parseFloat(raw))
    }
    if (!Number.isFinite(stack.at(-1))) throw new Error('Invalid result')
  }
  if (stack.length !== 1) throw new Error('Expected one result')
  return String(stack[0])
}
