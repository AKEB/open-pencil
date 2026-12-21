import assert from 'node:assert/strict'

import { listen } from '#cloud/runtime/node/listen'
import { withProxySSO } from '#cloud/runtime/node/proxy-sso'

// Bun's Request implementation does not exercise Node's native fetch constructor.
const server = await listen(
  withProxySSO(
    async (request) => {
      assert.equal(request.headers.get('x-openpencil-sso-login'), null)
      assert.equal(request.headers.get('x-openpencil-sso-email'), null)
      assert.equal(request.headers.get('cookie'), 'session=new')
      return new Response(new URL(request.url).pathname + new URL(request.url).search)
    },
    async () => new Response(null, { headers: { 'Set-Cookie': 'session=new; HttpOnly' } })
  ),
  0,
  '127.0.0.1'
)
try {
  const origin = 'http://127.0.0.1:' + server.url.port
  for (const path of ['/', '/documents/order?mode=dev']) {
    const response = await fetch(origin + path, {
      headers: {
        'x-openpencil-sso-login': 'designer',
        'x-openpencil-sso-email': 'designer@example.com',
        cookie: 'session=old'
      }
    })
    assert.equal(response.status, 200)
    assert.equal(await response.text(), path)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(response.headers.get('set-cookie'), 'session=new; HttpOnly')
  }
  assert.equal((await fetch(origin + '/')).status, 401)
  process.stdout.write('OK\n')
} finally {
  await server.close()
}
