import { timingSafeEqual } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'

// Private operator key. It is independent of the readership password and
// read again for every request, so rotation needs no service restart.
export function publisher(origin, keyFile) {
  if (!origin && !keyFile) return undefined
  if (!keyFile || !origin || new URL(origin).origin !== origin || !origin.startsWith('https://'))
    throw new Error('Use one HTTPS editor origin and a private key file')
  return async (request, site) => {
    const refuse = () =>
      new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } })
    if (request.headers.get('origin') !== origin || new URL(request.url).protocol !== 'https:')
      return refuse()
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Cache-Control': 'no-store',
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match'
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const reply = (data, status = 200) => Response.json(data, { headers, status })
    if (!authorized(request, keyFile)) return refuse()
    if (request.method === 'GET') return reply({ version: site.current() })
    if (request.method !== 'POST' || request.headers.get('content-type') !== 'application/zip')
      return refuse()
    const size = Number(request.headers.get('content-length'))
    if (!Number.isSafeInteger(size) || size <= 0 || size > 65000000) return reply({}, 413)
    const current = request.headers.get('if-match')
    if (!current || current !== site.current()) return reply({}, 409)
    try {
      const bytes = new Uint8Array(await request.arrayBuffer())
      if (bytes.length !== size) return reply({}, 400)
      return reply({ version: await site.publish(bytes, current) })
    } catch {
      return reply({}, 409)
    }
  }
}

function authorized(request, keyFile) {
  try {
    const info = statSync(keyFile)
    if (!info.isFile() || info.size > 256 || (info.mode & 0o077) !== 0) return false
    const secret = readFileSync(keyFile, 'utf8').trim()
    if (!/^[a-zA-Z0-9_-]{32,128}$/.test(secret)) return false
    const supplied = Buffer.from(request.headers.get('authorization') ?? '')
    const expected = Buffer.from('Bearer ' + secret)
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return false
    return true
  } catch {
    return false
  }
}
