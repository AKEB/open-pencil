import * as v from 'valibot'

import { variablesIn } from './variables-api.mjs'

const name = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(128))
const unit = v.pipe(v.number(), v.minValue(0), v.maxValue(1))
const value = v.union([
  v.pipe(v.number(), v.finite()),
  v.boolean(),
  v.pipe(v.string(), v.maxLength(4096)),
  v.strictObject({ alias: name }),
  v.strictObject({ r: unit, g: unit, b: unit, a: unit })
])
const create = v.strictObject({
  collection: name,
  modes: v.pipe(v.array(name), v.minLength(1), v.maxLength(32)),
  variables: v.pipe(
    v.array(
      v.strictObject({
        name,
        type: v.picklist(['FLOAT', 'COLOR', 'STRING', 'BOOLEAN']),
        values: v.array(value)
      })
    ),
    v.minLength(1),
    v.maxLength(500)
  )
})
const edit = v.strictObject({ collection: name, variable: name, mode: name, value })
const schema = v.pipe(v.string(), v.parseJson(), v.union([create, edit]))
function check(ok) {
  if (!ok) throw new Error('Invalid theme')
}
function convert(items, type, input) {
  if (typeof input === 'object' && 'alias' in input) {
    const target = items.get(input.alias)
    check(target && target.type === type)
    return { aliasId: target.id }
  }
  const kind = { FLOAT: 'number', BOOLEAN: 'boolean', STRING: 'string', COLOR: 'object' }
  check(typeof input === kind[type])
  return input
}
export function themeData(graph) {
  const names = [...graph.variableCollections.values()].filter((c) => !c.deleted).map((c) => c.name)
  if (!names.length) return { collections: [], variables: [] }
  const { groups, variables } = variablesIn(graph, names)
  return { collections: groups, variables: [...variables.values()] }
}
export function changeTheme(graph, body) {
  const request = v.parse(schema, body)
  const groups = [...graph.variableCollections.values()].filter(
    (c) => !c.deleted && c.name === request.collection
  )
  if ('modes' in request) {
    const { modes, variables } = request
    check(!groups.length && new Set(modes).size === modes.length)
    check(new Set(variables.map((item) => item.name)).size === variables.length)
    const group = graph.createCollection(request.collection)
    graph.renameMode(group.id, group.defaultModeId, modes[0])
    const ids = [
      group.defaultModeId,
      ...modes.slice(1).map((mode) => graph.createMode(group.id, mode))
    ]
    const items = new Map()
    for (const item of variables) {
      check(item.values.length === modes.length)
      items.set(item.name, graph.createVariable(item.name, item.type, group.id))
    }
    for (const item of variables) {
      const variable = items.get(item.name)
      variable.valuesByMode = Object.fromEntries(
        ids.map((id, i) => [id, convert(items, item.type, item.values[i])])
      )
    }
  } else {
    check(groups.length === 1)
    const [group] = groups
    const modes = group.modes.filter((m) => m.name === request.mode)
    check(modes.length === 1)
    const list = graph
      .getVariablesForCollection(group.id)
      .filter((item) => !item.deleted && !item.hiddenFromPublishing)
    const items = new Map(list.map((item) => [item.name, item]))
    const variable = items.get(request.variable)
    check(variable && items.size === list.length)
    variable.valuesByMode[modes[0].modeId] = convert(items, variable.type, request.value)
  }
  return themeData(graph)
}
