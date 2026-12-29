import assert from 'node:assert/strict'
import { request } from 'node:http'

import { listen } from '#cloud/runtime/node/listen'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

const app = new Hono()
  .use('/api/*', bodyLimit({ maxSize: 4 }))
  .delete('/api/documents/:id', (c) => c.body(null, 204))
  .post('/api/echo', async (c) => c.text(await c.req.text()))

const server = await listen((req) => app.fetch(req), 0, '127.0.0.1')
try {
  const origin = 'http://127.0.0.1:' + server.url.port
  // Explicitly omit Content-Length, as in a browser DELETE forwarded by the gateway.
  const status = await new Promise((resolve, reject) => {
    const req = request(origin + '/api/documents/test', { method: 'DELETE' }, (res) => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on('error', reject)
    req.end()
  })
  assert.equal(status, 204)
  for (const text of ['test', 'large']) {
    const body = new Blob([text]).stream()
    const response = await fetch(origin + '/api/echo', { method: 'POST', body, duplex: 'half' })
    assert.equal(response.status, text === 'test' ? 200 : 413)
    if (response.ok) assert.equal(await response.text(), text)
  }
  process.stdout.write('OK\n')
} finally {
  await server.close()
}
