import { listen } from '#cloud/runtime/node/listen'

/** Keep the same auth, URL parsing, headers and bodies when sockets are unavailable. */
export async function fixtureHTTP(handler: (request: Request) => Promise<Response>) {
  const server =
    process.env.MGLABS_TEST_TRANSPORT === 'memory' ? null : await listen(handler, 0, '127.0.0.1')
  let closed = false
  return {
    async request(path: string, options: RequestInit) {
      if (closed) throw new Error('Fixture offline')
      const request = new Request(new URL(path, server?.url ?? 'http://127.0.0.1'), options)
      return server ? fetch(request) : handler(request)
    },
    async close() {
      closed = true
      await server?.close()
    }
  }
}
