// A standalone read-only snapshot of explicitly selected collections, one .fig per process.
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { portfolio } from './adoption.mjs'
import { libraryAudit } from './approved-components.mjs'
import { hosting } from './hosting.mjs'

const digest = (value) => createHash('sha256').update(value).digest()
function literal(value) {
  if (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value))
    return value
  if (value && typeof value.aliasId === 'string') return { aliasId: value.aliasId }
  if (value && [value.r, value.g, value.b, value.a].every(Number.isFinite)) {
    const { r, g, b, a } = value
    return { r, g, b, a }
  }
  throw new Error('Unsupported expression or missing mode')
}
export function variablesIn(graph, approved) {
  const collections = [...graph.variableCollections.values()].filter(
    (c) => !c.deleted && approved.includes(c.name)
  )
  if (
    !approved.length ||
    new Set(approved).size !== approved.length ||
    approved.some((name) => collections.filter((c) => c.name === name).length !== 1)
  )
    throw new Error('Expected unique collection names')
  const variables = new Map()
  const groups = collections.map((c) => {
    const { id, name, defaultModeId } = c
    const modes = c.modes.map(({ modeId, name }) => ({ modeId, name }))
    for (const item of graph.getVariablesForCollection(id)) {
      if (item.deleted || item.hiddenFromPublishing) continue
      const valuesByMode = Object.fromEntries(
        modes.map(({ modeId }) => [modeId, literal(item.valuesByMode[modeId])])
      )
      variables.set(item.id, {
        id: item.id,
        name: item.name,
        collectionId: id,
        type: item.type,
        valuesByMode
      })
    }
    return { id, name, defaultModeId, modes }
  })
  const checked = new Set()
  function visit(id, seen) {
    if (checked.has(id)) return
    const item = variables.get(id)
    if (!item || seen.has(id) || seen.size > 128)
      throw new Error('Private, cyclic or missing dependency')
    seen.add(id)
    for (const value of Object.values(item.valuesByMode)) {
      if (typeof value === 'object' && Object.hasOwn(value, 'aliasId')) visit(value.aliasId, seen)
    }
    seen.delete(id)
    checked.add(id)
  }
  for (const id of variables.keys()) visit(id, new Set())
  return { groups, variables }
}
function reply(value) {
  const body = JSON.stringify(value)
  const etag = '"' + digest(body).toString('hex') + '"'
  return (request) => {
    const headers = {
      'Cache-Control': 'private, no-cache',
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Authorization',
      ETag: etag
    }
    if (request.headers.get('if-none-match') === etag)
      return new Response(null, { status: 304, headers })
    return new Response(request.method === 'HEAD' ? null : body, { headers })
  }
}
export function variablesAPI(graph, approved, origin, readToken, policy, history) {
  const { groups, variables } = variablesIn(graph, approved)
  const all = reply({ version: 1, collections: groups, variables: [...variables.values()] })
  const index = reply(groups)
  const libraries = policy === undefined ? null : reply(libraryAudit(graph, policy).report)
  const trends = history && libraries ? reply(history) : null
  const deny = (status) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
  return {
    fetch(request) {
      const url = new URL(request.url)
      if (url.origin !== origin || url.search) return deny(404)
      let token
      try {
        token = readToken()
      } catch {
        return deny(503)
      }
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(token ?? '')) return deny(503)
      if (
        !timingSafeEqual(
          digest(request.headers.get('authorization') ?? ''),
          digest('Bearer ' + token)
        )
      )
        return deny(401)
      if (request.method !== 'GET' && request.method !== 'HEAD') return deny(405)
      if (trends && url.pathname === '/api/v1/libraries/history') return trends(request)
      if (libraries && url.pathname === '/api/v1/libraries/usage') return libraries(request)
      if (url.pathname === '/api/v1/variables') return all(request)
      if (url.pathname === '/api/v1/collections') return index(request)
      const match = /^\/api\/v1\/variables\/([^/]+)$/.exec(url.pathname)
      if (!match) return deny(404)
      try {
        const variable = variables.get(decodeURIComponent(match[1]))
        return variable ? reply(variable)(request) : deny(404)
      } catch {
        return deny(404)
      }
    }
  }
}
if (import.meta.main) {
  const [file, keyFile, port, host, ...names] = process.argv.slice(2)
  const { origin, server } = hosting(Number(port), host)
  await initCodec()
  const graph = await parseFigFile(await Bun.file(file).arrayBuffer())
  const path = process.env.MGLABS_LIBRARY_POLICY
  const policy = path ? readFileSync(path, 'utf8') : undefined
  const snapshots = process.env.MGLABS_LIBRARY_HISTORY
  if (snapshots && !policy) throw new Error('Missing policy for history')
  const api = variablesAPI(
    graph,
    names,
    origin,
    () => readFileSync(keyFile, 'utf8').trim(),
    policy,
    snapshots ? await portfolio(readFileSync(snapshots, 'utf8'), policy) : undefined
  )
  Bun.serve({ ...server, fetch: api.fetch })
}
