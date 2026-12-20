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
  const { fields } = v.parse(widgetSchema, manifest)
  const rows = new Map(inspectProperties(graph, node).rows.map(([k, value]) => [k, value]))
  return {
    version: 1,
    layer: node.name,
    fields: [...new Set(fields)].map((key) => ({ key, value: rows.get(key) ?? null }))
  }
}
export function parseWidget(json: string) {
  return JSON.stringify(v.parse(widgetSchema, json), null, 2)
}

export function widgetFields(json: string) {
  return v.parse(widgetSchema, json).fields.join(', ')
}
