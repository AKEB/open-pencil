import { bytesToHex } from '@noble/hashes/utils.js'
import { toUint8Array, isValid } from 'js-base64'
import * as v from 'valibot'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

const identifierSchema = v.pipe(v.string(), v.regex(/^[A-Za-z][A-Za-z0-9_]*$/))
const mappingSchema = v.pipe(
  v.string(),
  v.maxLength(8192),
  v.parseJson(),
  v.strictObject({
    version: v.literal(1),
    from: v.pipe(v.string(), v.regex(/^[@A-Za-z0-9_./-]+$/)),
    name: v.pipe(v.string(), v.regex(/^[A-Z][A-Za-z0-9_]*$/)),
    props: v.record(
      identifierSchema,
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
  if (!master || !['COMPONENT', 'COMPONENT_SET'].includes(master.type)) return undefined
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
      (Object.hasOwn(node.componentPropertyAssignments, definition.id)
        ? node.componentPropertyAssignments[definition.id]
        : undefined) ??
        values.get(definition.name) ??
        String(definition.defaultValue)
    )
  }
  values.set('$name', node.name)
  return { target, values }
}
export function linkedCode(raw: string, values: Map<string, string>, vue: boolean) {
  const parsed = v.safeParse(mappingSchema, raw)
  if (!parsed.success) return undefined
  const { name, from, props } = parsed.output
  const attrs = []
  for (const [key, source] of Object.entries(props)) {
    const binding =
      typeof source === 'string' ? { source, type: 'string' as const, options: undefined } : source
    const input = values.get(binding.source)
    if (input === undefined) return undefined
    if (binding.options && !Object.hasOwn(binding.options, input)) return undefined
    const value = binding.options ? binding.options[input] : input
    if (/^on|^vHtml$|^innerHTML$|^dangerouslySetInnerHTML$/i.test(key)) return undefined
    let typed: string | boolean | number = value
    if (binding.type === 'boolean') {
      if (!/^(true|false)$/i.test(value)) return undefined
      typed = value.toLowerCase() === 'true'
    } else if (binding.type === 'number') {
      if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return undefined
      typed = Number(value)
      if (!Number.isFinite(typed) || Math.abs(typed) > Number.MAX_SAFE_INTEGER) return undefined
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
  return vue
    ? `<script setup>\n${line}\n</script>\n<template>${tag}</template>`
    : line + '\n\nexport default function () {\n  return ' + tag + '\n}'
}

const manifestSchema = v.pipe(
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
  const result = v.safeParse(manifestSchema, json)
  if (!result.success) throw new Error('Invalid component mapping or source revision')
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
    if (!node || node.locked) throw new Error('Invalid component mapping or source revision')
    const data = mappingTarget(graph, node),
      value = JSON.stringify(mapping)
    if (!data || !linkedCode(value, data.values, false))
      throw new Error('Invalid component mapping or source revision')
    return { id: node.id, key: 'mapping' as const, value, layer }
  })
}
const MANIFEST_TIMEOUT_MS = 15000
const fileSchema = v.strictObject({
  content_sha256: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
  commit_id: v.pipe(v.string(), v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
  encoding: v.literal('base64'),
  content: v.pipe(
    v.string(),
    v.maxLength(200000),
    v.check((value: string) => isValid(value))
  )
})
export async function gitlabLibrary(
  project: string,
  ref: string,
  token: string,
  expected = '',
  manifest = 'mglabs.json',
  send: (url: string, init: RequestInit) => Promise<Response> = fetch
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
    throw new Error('Invalid component mapping or source revision')
  const path = encodeURIComponent(url.pathname.slice(1))
  const response = await send(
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
      signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS),
      headers: token ? { 'PRIVATE-TOKEN': token } : {}
    }
  )
  const { commit_id, encoding, content, content_sha256 } = await readManifest(response)
  const file = v.safeParse(fileSchema, { commit_id, encoding, content, content_sha256 })
  if (!file.success) throw new Error('Invalid component mapping or source revision')
  const pinned = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(ref)
  if (
    (expected && file.output.commit_id !== expected.toLowerCase()) ||
    (pinned && file.output.commit_id !== ref.toLowerCase())
  )
    throw new Error('Invalid component mapping or source revision')
  const bytes = toUint8Array(file.output.content).slice()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const sum = bytesToHex(digest)
  if (sum !== file.output.content_sha256)
    throw new Error('Invalid component mapping or source revision')
  return {
    revision: file.output.commit_id,
    json: new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }
}

async function readManifest(response: Response) {
  if (!response.ok || Number(response.headers.get('content-length')) > 300000)
    throw new Error('Invalid component mapping or source revision')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing manifest')
  let size = 0
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let body = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    size += chunk.value.byteLength
    if (size > 300000) {
      await reader.cancel()
      throw new Error('Manifest too large')
    }
    body += decoder.decode(chunk.value, { stream: true })
  }
  return JSON.parse(body + decoder.decode())
}
