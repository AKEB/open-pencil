// Deployment inputs belong to the operator. A half-configured endpoint must not fall back to HTTP.
import { readFileSync } from 'node:fs'

export function hosting(port, host, env = process.env) {
  const cert = env.MGLABS_TLS_CERT,
    key = env.MGLABS_TLS_KEY
  const hostname = env.MGLABS_BIND ?? '127.0.0.1'
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port')
  if (!['127.0.0.1', '0.0.0.0'].includes(hostname)) throw new Error('Invalid binding')
  const secure = cert !== undefined || key !== undefined
  if (!secure && hostname !== '127.0.0.1') throw new Error('Public listener requires TLS')
  if (secure && (!cert || !key)) throw new Error('Both TLS files are required')
  const origin = (secure ? 'https://' : 'http://') + host
  const url = new URL(origin)
  if (!/^[a-z0-9.-]+(:[0-9]+)?$/.test(host) || url.origin !== origin)
    throw new Error('Use a dedicated canonical host')
  const tls = secure ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined
  return { origin, server: { hostname, port, tls } }
}
