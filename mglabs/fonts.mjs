import { createHash, timingSafeEqual, randomUUID } from 'node:crypto'
import { readFile, writeFile, readdir, mkdir, link, unlink } from 'node:fs/promises'
import { join } from 'node:path'

const limit = 16 * 1024 * 1024
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
function validFont(data) {
  if (data.length < 28 || data.length > limit || data.readUInt32BE(0) !== 65536) return false
  const count = data.readUInt16BE(4)
  if (!count || count > 512 || data.length < 12 + count * 16) return false
  const tags = new Set()
  for (let i = 12; i < 12 + 16 * count; i += 16) {
    const offset = data.readUInt32BE(i + 8)
    if (offset < 12 + 16 * count || offset + data.readUInt32BE(i + 12) > data.length) return false
    tags.add(data.toString('ascii', i, i + 4))
  }
  return ['head', 'cmap', 'glyf', 'name', 'hhea', 'maxp', 'loca'].every((t) => tags.has(t))
}
const styles = new Set(['Regular', 'Bold', 'Italic', 'Bold Italic'])
const namePattern = /^[\p{L}\d][\p{L}\d ._-]{0,59}$/u
// Administrative publication only. The serving account needs read access only.
export async function publishFace(root, family, style, path, approval) {
  if (
    !namePattern.test(family) ||
    family.trim() !== family ||
    !styles.has(style) ||
    !approval?.trim() ||
    approval.length > 256
  )
    throw new Error('Provide a family, style and internal distribution approval.')
  const data = await readFile(path)
  if (!validFont(data)) throw new Error('Expected an approved TrueType file, up to 16 MiB.')
  const id = hash(data)
  const key = hash(family.toLowerCase() + '|' + style)
  await mkdir(root, { recursive: true, mode: 0o700 })
  const tmp = join(root, '.' + randomUUID())
  const tmpFace = tmp + '.face'
  try {
    await writeFile(tmp, data, { mode: 0o600, flag: 'wx' })
    await link(tmp, join(root, id + '.ttf')).catch((error) => {
      if (error.code !== 'EEXIST') throw error
    })
    await writeFile(tmpFace, JSON.stringify({ family: 'Team · ' + family, style, id, approval }), {
      mode: 0o600,
      flag: 'wx'
    })
    await link(tmpFace, join(root, key + '.face'))
  } finally {
    await Promise.all(
      [tmp, tmpFace].map((f) =>
        unlink(f).catch((error) => {
          if (error.code !== 'ENOENT') throw error
        })
      )
    )
  }
  return { key, id }
}
async function catalog(root) {
  const names = (await readdir(root)).filter((name) => /^[a-f0-9]{64}\.face$/.test(name))
  if (names.length > 200) throw new Error('Catalog is too large')
  return Promise.all(
    names.map(async (name) => {
      const { family, style, id } = JSON.parse(await readFile(join(root, name), 'utf8'))
      if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid catalog')
      return { family, style, id }
    })
  )
}
export function fontService(root, secret) {
  if (!/^[A-Za-z0-9_-]{40,128}$/.test(secret ?? ''))
    throw new Error('Configure a dedicated proxy secret')
  return async (request) => {
    const headers = {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin'
    }
    const deny = () => new Response(null, { status: 404, headers })
    const user = request.headers.get('x-team-user')
    const token = Buffer.from(request.headers.get('x-team-key') ?? '')
    if (
      request.method !== 'GET' ||
      !user ||
      token.length !== secret.length ||
      !timingSafeEqual(token, Buffer.from(secret))
    )
      return deny()
    try {
      const members = JSON.parse(await readFile(join(root, 'members.json'), 'utf8'))
      if (!Array.isArray(members) || !members.includes(user)) return deny()
      const path = new URL(request.url).pathname
      const list = await catalog(root)
      if (path === '/team-fonts/index.json') return Response.json(list, { headers })
      const face = list.find((item) => path === '/team-fonts/' + item.id + '.ttf')
      if (!face) return deny()
      const bytes = await readFile(join(root, face.id + '.ttf'))
      if (!validFont(bytes) || hash(bytes) !== face.id) return deny()
      return new Response(bytes, { headers: { ...headers, 'Content-Type': 'font/ttf' } })
    } catch {
      return deny()
    }
  }
}
if (import.meta.main) {
  const [op, root, ...args] = Bun.argv.slice(2)
  if (!root) throw new Error('Provide a private team folder')
  if (op === 'publish')
    process.stdout.write(JSON.stringify(await publishFace(root, ...args)) + '\n')
  else if (op === 'serve')
    Bun.serve({
      hostname: '127.0.0.1',
      port: Number(process.env.PORT ?? 3282),
      fetch: fontService(root, process.env.MGLABS_FONT_PROXY_KEY)
    })
  else throw new Error('Expected publish or serve')
}
