// Serves a single operator-approved design. Never point this at a user uploads directory.
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile, link, open, unlink, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { parseFigFile, exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { OPEN_PENCIL_PLUGIN_DATA, readPluginData } from '@open-pencil/scene-graph/plugin-data'

import { notes } from '@/app/editor/handoff/annotations'
import { anchors, dimension, measures } from '@/app/editor/handoff/measure'
import { baseline } from '@/app/editor/handoff/versions'

import { componentList } from './components.mjs'
import { hosting } from './hosting.mjs'
import { themeData, changeTheme } from './token-mutations.mjs'

const hash = (value) => createHash('sha256').update(value).digest()
const tag = (id, data) => '"' + id + '-' + hash(data).toString('hex') + '"'
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const deny = (status) => new Response(null, { status, headers })
const json = (data, etag, status = 200) =>
  Response.json(data, { status, headers: { ...headers, ETag: etag } })
const parse = (data) =>
  parseFigFile(data.buffer.slice(data.byteOffset, data.byteOffset + data.length))

function details(graph, node, maps) {
  const page = graph.pageOf(node.id)
  if (!maps.has(page)) maps.set(page, anchors(graph, page))
  const saved = baseline(node)
  return {
    id: node.id,
    name: node.name,
    status: node.status,
    baseline: saved
      ? { author: saved.author, version: saved.version, date: saved.date, layers: saved.layers }
      : null,
    notes: [...notes(node).values()],
    measures: measures(node).map((m) => ({
      ...m,
      value: dimension(graph, node, m, maps.get(page))?.value ?? null
    }))
  }
}
function view(graph, kind, query, visibleOnly = false) {
  const limit = query.get('limit') ?? '50',
    after = query.get('after') ?? '0'
  if (
    !/^\d{1,9}$/.test(after) ||
    !/^\d{1,3}$/.test(limit) ||
    Number(limit) < 1 ||
    Number(limit) > 100
  )
    return null
  const all = []
  const pending = graph.getPages().reverse()
  const seen = new Set()
  while (pending.length) {
    const node = pending.pop()
    if (seen.has(node.id)) throw new Error('Duplicate node')
    seen.add(node.id)
    if (visibleOnly && (!node.visible || node.internalOnly || node.opacity === 0)) continue
    all.push(node)
    if (all.length > Number(after) + Number(limit)) break
    for (let i = node.childIds.length - 1; i >= 0; i--) {
      const child = graph.getNode(node.childIds[i])
      if (child) pending.push(child)
    }
  }
  const start = Number(after),
    end = start + Number(limit)
  const nodes = all.slice(start, end)
  const data = { next: all.length > end ? String(end) : null }
  if (kind === 'tree')
    return {
      ...data,
      items: nodes.map(
        ({ id, name, type, parentId, x, y, width, height, rotation, visible, text }) => ({
          id,
          name,
          type,
          parentId,
          x,
          y,
          width,
          height,
          rotation,
          visible,
          text
        })
      )
    }
  const maps = new Map()
  const selected = new Set(nodes.map((node) => node.id))
  const discussions =
    readPluginData(graph.getNode(graph.rootId).pluginData, OPEN_PENCIL_PLUGIN_DATA.comments) ?? []
  const comments = discussions
    .filter((c) => !c.deleted && selected.has(c.nodeId ?? c.pageId))
    .map((c) => ({ ...c, replies: c.replies.filter((reply) => !reply.deleted) }))
  return { ...data, comments, items: nodes.map((node) => details(graph, node, maps)) }
}

async function publish(dir, version, bytes) {
  const stage = join(dir, '.' + randomUUID())
  const file = await open(stage, 'wx', 0o600)
  try {
    try {
      await file.writeFile(bytes)
      await file.sync()
    } finally {
      await file.close()
    }
    // Hard link is an atomic create-if-absent even across two independent workers.
    await link(stage, join(dir, version + '.fig'))
  } finally {
    await unlink(stage)
  }
}
async function update(req, dir, version, data) {
  const expected = req.headers.get('if-match')
  if (!expected) return deny(428)
  if (expected !== tag(version, data)) return deny(412)
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return deny(415)
  if (!req.body || Number(req.headers.get('content-length')) > 262144) return deny(413)
  const chunks = []
  let length = 0
  for await (const chunk of req.body) {
    length += chunk.length
    if (length > 262144) return deny(413)
    chunks.push(chunk)
  }
  const graph = await parse(data)
  let bytes
  try {
    const expectedTheme = changeTheme(graph, Buffer.concat(chunks).toString('utf8'))
    bytes = await exportFigFile(graph)
    const roundTrip = await parse(bytes)
    const actual = themeData(roundTrip)
    if (JSON.stringify(expectedTheme) !== JSON.stringify(actual)) return deny(422)
  } catch {
    return deny(422)
  }
  try {
    await publish(dir, version + 1, bytes)
  } catch (error) {
    if (error.code === 'EEXIST') return deny(412)
    throw error
  }
  return json({ version: version + 1 }, tag(version + 1, bytes), 201)
}

export function designAPI(
  dir,
  slug,
  origin,
  readKey,
  writeKey,
  perMinute = 60,
  previewKey = undefined
) {
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) throw new Error('Invalid design name')
  const usage = new Map()
  const base = '/api/v1/designs/' + slug + '/'
  async function route(req, url, publish, preview) {
    const path = url.pathname.slice(base.length)
    const write = path === 'variables' && req.method === 'POST'
    if (write && !publish) return deny(403)
    if (!write && req.method !== 'GET') return deny(405)
    const match = /^versions\/([1-9]\d{0,8})\/(file|tree|handoff|variables|components)$/.exec(path)
    if (!match && !write && path !== 'versions') return deny(404)
    if (preview && path !== 'versions' && match?.[2] !== 'tree') return deny(403)
    const versions = (await readdir(dir))
      .filter((n) => /^[1-9]\d{0,8}\.fig$/.test(n))
      .map((n) => Number.parseInt(n, 10))
      .sort((a, b) => a - b)
    const version = match ? Number(match[1]) : versions.at(-1)
    if (!version || !versions.includes(version)) return deny(404)
    const data = await readFile(join(dir, version + '.fig'))
    if (write) return await update(req, dir, version, data)
    const etag = tag(version, data)
    if (path === 'versions') return json({ versions, latest: version }, etag)
    const kind = match[2]
    if (kind === 'file')
      return new Response(data, {
        headers: {
          ...headers,
          ETag: etag,
          'Content-Disposition': 'attachment; filename="' + slug + '-' + version + '.fig"',
          'Content-Type': 'application/octet-stream'
        }
      })
    return content(req, url, etag, data, version, kind, preview)
  }
  async function content(req, url, etag, data, version, kind, preview) {
    const required = req.headers.get('if-match')
    if (required !== null && required !== etag) return deny(412)
    const graph = await parse(data)
    if (kind === 'components') return componentList(graph, url.searchParams, etag, headers)
    const result =
      kind === 'variables' ? themeData(graph) : view(graph, kind, url.searchParams, preview)
    return result ? json({ version, ...result }, etag) : deny(400)
  }
  function validKeys(keys) {
    return (
      new Set(keys).size === keys.length && keys.every((key) => /^[\w-]{32,128}$/.test(key ?? ''))
    )
  }
  let busy = 0
  return async (req) => {
    try {
      const url = new URL(req.url)
      if (url.origin !== origin || !url.pathname.startsWith(base)) return deny(404)
      const reader = readKey(),
        writer = writeKey?.(),
        viewer = previewKey?.()
      const keys = [reader, ...(writeKey ? [writer] : []), ...(previewKey ? [viewer] : [])]
      if (!validKeys(keys)) return deny(503)
      const credential = hash(req.headers.get('authorization') ?? '')
      const publish = writer && timingSafeEqual(credential, hash('Bearer ' + writer))
      const preview = viewer && timingSafeEqual(credential, hash('Bearer ' + viewer))
      if (!preview && !publish && !timingSafeEqual(credential, hash('Bearer ' + reader)))
        return deny(401)
      let role = 'reader'
      if (publish) role = 'publisher'
      if (preview) role = 'preview'
      const now = Date.now()
      const hits = (usage.get(role) ?? []).filter((t) => now - t < 60000)
      if (hits.length >= perMinute || busy >= 4) return deny(429)
      usage.set(role, [...hits, now])
      busy++
      try {
        return await route(req, url, publish, preview)
      } finally {
        busy--
      }
    } catch {
      return deny(503)
    }
  }
}
if (import.meta.main) {
  const [dir, slug, port, host, reader, writer] = process.argv.slice(2)
  const { server, origin } = hosting(Number(port), host)
  const key = (path) => () => readFileSync(path, 'utf8').trim()
  await initCodec()
  Bun.serve({
    ...server,
    maxRequestBodySize: 262144,
    fetch: designAPI(
      dir,
      slug,
      origin,
      key(reader),
      writer ? key(writer) : undefined,
      60,
      process.env.MGLABS_VISIBLE_TREE_KEY_FILE
        ? key(process.env.MGLABS_VISIBLE_TREE_KEY_FILE)
        : undefined
    )
  })
}
