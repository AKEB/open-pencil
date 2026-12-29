import { createServer } from 'node:http'

import { getRequestListener } from '@hono/node-server'

// Hono's bodyLimit reconstructs requests of unknown length with the native Request
// constructor. Node cannot use the adapter's lazy Request wrapper as its input.
function streamingRequest(request: Request): Request {
  const { method, headers } = request
  if (headers.has('content-length') && !headers.has('transfer-encoding')) return request
  if (!request.body || method === 'TRACE') return request

  const init = {
    method,
    headers,
    signal: request.signal,
    body: request.body,
    duplex: 'half' as const
  }
  return new Request(request.url, init)
}

/** Serves a fetch handler over Node HTTP and resolves once the port is bound. */
export async function listen(
  fetch: (request: Request) => Promise<Response>,
  port: number,
  hostname: string
) {
  // Other servers may share this process and require native Fetch responses.
  const listener = getRequestListener((request) => fetch(streamingRequest(request)), {
    overrideGlobalObjects: false
  })
  const server = createServer((request, response) => {
    void listener(request, response)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, hostname, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  const boundPort = typeof address === 'object' && address ? address.port : port
  return {
    url: new URL(`http://localhost:${boundPort}`),
    http: server,
    close: () =>
      new Promise<void>((done, fail) => {
        server.close((error) => {
          if (error) fail(error)
          else done()
        })
      })
  }
}
