// Run the packaged executable from a clean directory without any global runtime.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const binary = resolve(process.argv[2])
const version = JSON.parse(await readFile('package.json', 'utf8')).version
const dir = await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'op-mcp-'))
const auth = randomBytes(32).toString('hex')
const discovery = join(dir, 'mcp.json')
const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
const port = probe.address().port
await new Promise((resolve) => probe.close(resolve))
const base = 'http://127.0.0.1:' + port
const opts = {
  cwd: dir,
  env: {
    PATH: dir,
    HOME: dir,
    USERPROFILE: dir,
    TMPDIR: dir,
    TEMP: dir,
    TMP: dir,
    SystemRoot: process.env.SystemRoot,
    PORT: String(port),
    OPENPENCIL_MCP_AUTH_TOKEN: auth,
    OPENPENCIL_MCP_SOCKET: join(dir, 'mcp.sock'),
    OPENPENCIL_MCP_DISCOVERY_PATH: discovery,
    OPENPENCIL_MCP_ROOT: dir,
    OPENPENCIL_MCP_EXIT_ON_STDIN_CLOSE: '1'
  }
}
assert.equal(
  execFileSync(binary, ['--version'], { ...opts, timeout: 20000 })
    .toString()
    .trim(),
  version
)
const child = spawn(binary, [], { ...opts, stdio: ['pipe', 'ignore', 'inherit'] })
const exit = once(child, 'exit')
const request = (path, token, options = {}) =>
  fetch(base + path, {
    signal: AbortSignal.timeout(6000),
    ...options,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...options.headers }
  })
let ws
try {
  let info
  for (let i = 0; i < 150 && child.exitCode === null; i++) {
    const data = await readFile(discovery, 'utf8').catch(() => null)
    if (data) {
      info = JSON.parse(data)
      break
    }
    await delay(100)
  }
  assert.ok(info && info.authToken === auth && info.clientToken && info.httpPort === port)
  const health = await (await request('/health', auth)).json()
  assert.ok(health.embedded && health.clientTokens && health.authRequired && !health.installCommand)
  assert.equal(health.version, version)
  assert.ok(health.tools.length)
  await writeFile(join(dir, 'check.txt'), 'test')
  assert.equal((await request('/files/check.txt')).status, 401)
  assert.equal((await request('/files/check.txt', info.clientToken)).status, 403)
  assert.equal(await (await request('/files/check.txt', auth)).text(), 'test')
  ws = new WebSocket(base.replace('http:', 'ws:'))
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
  ws.send(JSON.stringify({ type: 'register', token: auth }))
  for (let i = 0; i < 50; i++) {
    if ((await (await request('/health')).json()).status === 'ok') break
    await delay(50)
  }
  assert.equal((await (await request('/health')).json()).status, 'ok')
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream'
  }
  const rpc = (method, params, id) =>
    request('/mcp', info.clientToken, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', method, params, id })
    })
  const init = await rpc(
    'initialize',
    {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'mglabs-smoke', version }
    },
    1
  )
  assert.equal(init.status, 200)
  assert.equal((await init.json()).result.serverInfo.version, version)
  headers['mcp-session-id'] = init.headers.get('mcp-session-id')
  assert.ok(headers['mcp-session-id'])
  assert.ok((await rpc('notifications/initialized', {})).ok)
  const { result } = await (await rpc('tools/list', {}, 2)).json()
  assert.ok(result.tools.some((tool) => tool.name === 'get_selection'))
  console.log('Embedded MCP', version, 'registered,', result.tools.length, 'tools')
} finally {
  ws?.close()
  child.stdin.end()
  const timer = setTimeout(() => child.kill(), 8000)
  const [code] = await exit
  clearTimeout(timer)
  await rm(dir, { recursive: true, force: true })
  assert.equal(code, 0)
}
