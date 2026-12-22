// Optional Bun test preload. Dispatch Fetch requests to the same handler in memory.
// No listener, DNS or upstream forwarding. Run only in a dedicated bun test process.
const handlers = new Map()
let next = 35000
Bun.serve = (options) => {
  if (options.port !== 0 || !['localhost', '127.0.0.1', undefined].includes(options.hostname))
    throw new Error('Expected a loopback fixture')
  const port = next++
  const url = new URL('http://' + (options.hostname || 'localhost') + ':' + port + '/')
  let handler = options.fetch
  const service = {
    url,
    port,
    hostname: url.hostname,
    reload(opts) {
      handler = opts.fetch
    },
    stop() {
      handlers.delete(url.origin)
    }
  }
  handlers.set(url.origin, (r) => handler(r, service))
  return service
}
const dispatch = async (input, init) => {
  const request = new Request(input, init)
  const send = handlers.get(new URL(request.url).origin)
  if (!send) throw new TypeError('No local fixture')
  request.signal.throwIfAborted()
  const response = await send(request)
  request.signal.throwIfAborted()
  if (!response) throw new TypeError('Closed fixture')
  return new Response(response.body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText
  })
}
globalThis.fetch = Object.assign(dispatch, { preconnect: () => undefined })
