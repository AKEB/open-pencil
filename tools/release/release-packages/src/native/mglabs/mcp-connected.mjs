// The native save test has opened a fixture in the editor. A listening server
// alone is insufficient — only a registered editor makes /health report ok.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const version = JSON.parse(await readFile('package.json', 'utf8')).version
for (let attempt = 0; attempt < 30; attempt++) {
  const health = await fetch('http://127.0.0.1:7601/health', { signal: AbortSignal.timeout(1000) })
    .then((response) => response.json())
    .catch(() => null)
  if (health?.status === 'ok') {
    assert.equal(health.version, version)
    assert.ok(health.embedded && health.authRequired && health.clientTokens)
    console.log('Desktop connected to embedded MCP', version)
    break
  }
  if (attempt === 29) throw new Error('Editor did not register with the bundled MCP server')
  await delay(500)
}

// Exercise a real tool over stdio. No discovery path, socket or token is
// passed to the bridge. It must find the editor in the current user's profile.
if (process.argv[2]) {
  const child = spawn(process.argv[2], ['--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const timer = setTimeout(() => child.kill(), 20000)
  const send = (method, params, id) =>
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n')
  async function response(id) {
    for (;;) {
      const line = await lines.next()
      assert.ok(!line.done, 'stdio bridge closed before replying')
      const message = JSON.parse(line.value)
      if (message.id === id) {
        assert.ok(message.result && !message.result.isError, 'MCP request failed')
        return message.result
      }
    }
  }
  try {
    send(
      'initialize',
      {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'desktop-smoke', version }
      },
      1
    )
    assert.equal((await response(1)).serverInfo.version, version)
    send('notifications/initialized', {})
    send('tools/call', { name: 'get_page_tree', arguments: {} }, 2)
    const tree = await response(2)
    assert.ok(tree.content.some((item) => item.type === 'text' && item.text.includes('Offers')))
    console.log('Verified the Offers frame over MCP stdio')
  } finally {
    clearTimeout(timer)
    child.stdin.end()
    child.kill()
  }
}
