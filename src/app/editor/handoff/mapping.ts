import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

const identifier = v.pipe(v.string(), v.regex(/^[A-Za-z][A-Za-z0-9_]*$/))
const schema = v.pipe(
  v.string(),
  v.maxLength(8192),
  v.parseJson(),
  v.strictObject({
    version: v.literal(1),
    from: v.pipe(v.string(), v.regex(/^[@A-Za-z0-9_./-]+$/)),
    name: v.pipe(v.string(), v.regex(/^[A-Z][A-Za-z0-9_]*$/)),
    props: v.record(
      identifier,
      v.union([
        v.string(),
        v.strictObject({
          source: v.string(),
          type: v.picklist(['string', 'boolean', 'number']),
          options: v.optional(v.record(v.string(), v.string()))
        })
      ])
    )
  })
)
export function mappingTarget(graph: SceneGraph, node: SceneNode) {
  const master = node.componentId ? graph.getNode(node.componentId) : node
  if (!master || !['COMPONENT', 'COMPONENT_SET'].includes(master.type)) return
  const parent = graph.getNode(master.parentId ?? '')
  const target = parent?.type === 'COMPONENT_SET' ? parent : master
  const values = new Map(
    Object.entries({ ...master.componentPropertyValues, ...node.componentPropertyValues })
  )
  for (const definition of [
    ...master.componentPropertyDefinitions,
    ...target.componentPropertyDefinitions
  ]) {
    values.set(
      definition.name,
      node.componentPropertyAssignments[definition.id] ??
        values.get(definition.name) ??
        String(definition.defaultValue)
    )
  }
  values.set('$name', node.name)
  return { target, values }
}
export function linkedCode(raw: string, values: Map<string, string>, vue: boolean) {
  const parsed = v.safeParse(schema, raw)
  if (!parsed.success) return
  const { name, from, props } = parsed.output
  const attrs = []
  for (const [key, source] of Object.entries(props)) {
    const binding =
      typeof source === 'string' ? { source, type: 'string' as const, options: undefined } : source
    const input = values.get(binding.source)
    if (input === undefined) return
    const value = binding.options
      ? Object.hasOwn(binding.options, input)
        ? binding.options[input]
        : undefined
      : input
    if (value === undefined || /^on|^vHtml$|^innerHTML$|^dangerouslySetInnerHTML$/i.test(key))
      return
    let typed: string | boolean | number = value
    if (binding.type === 'boolean') {
      if (!/^(true|false)$/i.test(value)) return
      typed = value.toLowerCase() === 'true'
    } else if (binding.type === 'number') {
      if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return
      typed = Number(value)
      if (!Number.isFinite(typed) || Math.abs(typed) > Number.MAX_SAFE_INTEGER) return
    }
    const literal = JSON.stringify(typed)
      .replaceAll('<', '\\u003c')
      .replaceAll('>', '\\u003e')
      .replaceAll('&', '\\u0026')
      .replaceAll("'", '\\u0027')
    attrs.push(vue ? `:${key}='${literal}'` : `${key}={${literal}}`)
  }
  const line = `import { ${name} } from "${from}"`
  const tag = '<' + [name, ...attrs].join(' ') + ' />'
  return vue ? `<script setup>\n${line}\n</script>\n<template>${tag}</template>` : line + '\n' + tag
}

const manifest = v.pipe(
  v.string(),
  v.maxLength(131072),
  v.parseJson(),
  v.strictObject({
    version: v.literal(1),
    components: v.pipe(
      v.array(v.strictObject({ layer: v.string(), mapping: v.unknown() })),
      v.minLength(1),
      v.maxLength(100)
    )
  })
)
export function companyMappings(graph: SceneGraph, page: string, json: string) {
  const result = v.safeParse(manifest, json)
  if (!result.success) throw Error()
  const targets = new Map<string, SceneNode | null>()
  for (const node of graph.getAllNodes()) {
    if (
      !['COMPONENT', 'COMPONENT_SET'].includes(node.type) ||
      graph.pageOf(node.id) !== page ||
      graph.getNode(node.parentId ?? '')?.type === 'COMPONENT_SET'
    )
      continue
    targets.set(node.name, targets.has(node.name) ? null : node)
  }
  return result.output.components.map(({ layer, mapping }) => {
    const node = targets.get(layer)
    targets.delete(layer)
    if (!node || node.locked) throw Error()
    const data = mappingTarget(graph, node),
      value = JSON.stringify(mapping)
    if (!data || !linkedCode(value, data.values, false)) throw Error()
    return { id: node.id, key: 'mapping' as const, value, layer }
  })
}
const fileSchema = v.strictObject({
  content_sha256: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
  commit_id: v.pipe(v.string(), v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
  encoding: v.literal('base64'),
  content: v.pipe(v.string(), v.maxLength(200000))
})
export async function gitlabLibrary(
  project: string,
  ref: string,
  token: string,
  expected = '',
  manifest = 'mglabs.json'
) {
  const url = new URL(project)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/[\w.-]+(?:\/[\w.-]+)+$/.test(url.pathname) ||
    !ref.trim() ||
    !/^(?:[a-zA-Z0-9_-][\w.-]*\/)*[a-zA-Z0-9_-][\w.-]*\.json$/.test(manifest)
  )
    throw Error()
  const path = encodeURIComponent(url.pathname.slice(1))
  const response = await fetch(
    url.origin +
      '/api/v4/projects/' +
      path +
      '/repository/files/' +
      encodeURIComponent(manifest) +
      '?ref=' +
      encodeURIComponent(ref),
    {
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(15000),
      headers: token ? { 'PRIVATE-TOKEN': token } : {}
    }
  )
  if (!response.ok || Number(response.headers.get('content-length')) > 300000) throw Error()
  const { commit_id, encoding, content, content_sha256 } = await response.json()
  const file = v.safeParse(fileSchema, { commit_id, encoding, content, content_sha256 })
  if (!file.success) throw Error()
  const pinned = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(ref)
  if (
    (expected && file.output.commit_id !== expected.toLowerCase()) ||
    (pinned && file.output.commit_id !== ref.toLowerCase())
  )
    throw Error()
  const bytes = Uint8Array.from(atob(file.output.content), (c) => c.charCodeAt(0))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const sum = Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('')
  if (sum !== file.output.content_sha256) throw Error()
  return {
    revision: file.output.commit_id,
    json: new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }
}
