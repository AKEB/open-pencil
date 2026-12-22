import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A failed localhost probe should leave time to retry while Apache starts.
const PROBE_TIMEOUT_MS = 800

/** Optional macOS integration test. Both listeners are private to the machine. */
export async function proxyThroughApache(
  handler: (request: Request) => Response | Promise<Response>
) {
  const dir = await mkdtemp(join(tmpdir(), 'handoff-proxy-'))
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: handler })
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
  const port = probe.port
  probe.stop(true)
  const url = 'http://127.0.0.1:' + port
  const modules = [
    'mpm_event',
    'unixd',
    'authz_core',
    'proxy',
    'proxy_http',
    'rewrite',
    'log_config'
  ]
  const config = join(dir, 'httpd.conf')
  const access = join(dir, 'access.log')
  const logs = async () => ({
    access: await readFile(access, 'utf8'),
    error: await readFile(log, 'utf8')
  })
  const log = join(dir, 'httpd.log')
  let child: ReturnType<typeof Bun.spawn> | undefined
  async function close() {
    if (child) {
      child.kill()
      await child.exited
    }
    server.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
  try {
    await writeFile(
      config,
      [
        'ServerRoot "' + dir + '"',
        'Listen 127.0.0.1:' + port,
        'DefaultRuntimeDir "' + dir + '"',
        'Mutex flock:' + dir,
        'ServerName 127.0.0.1',
        'PidFile "' + dir + '/proxy.pid"',
        'ErrorLog "' + log + '"',
        ...modules.map(
          (name) => 'LoadModule ' + name + '_module /usr/libexec/apache2/mod_' + name + '.so'
        ),
        'CustomLog "' + access + '" "%m %>s"',
        'ProxyRequests Off',
        'LimitRequestBody 1048576',
        // mod_proxy can stream a request without invoking the core input filter.
        'RewriteEngine On',
        'RewriteCond %{HTTP:Content-Length} -gt1048576',
        'RewriteRule ^ - [R=413,L]',
        '<Location "/">',
        'Require all granted',
        '</Location>',
        'ProxyPass / http://127.0.0.1:' + server.port + '/'
      ].join('\n') + '\n'
    )
    child = Bun.spawn(['/usr/sbin/httpd', '-X', '-f', config], {
      stderr: 'inherit',
      stdout: 'ignore'
    })
    // Loading the system modules can exceed two seconds on a busy build host.
    const deadline = Date.now() + 15000
    let status = 0
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break
      try {
        const response = await fetch(url + '/api/presentations/unavailable/0', {
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS)
        })
        status = response.status
        await response.body?.cancel()
        if (response.status === 404) return { url, close, logs }
      } catch {
        if (child.exitCode !== null) break
      }
      await Bun.sleep(50)
    }
    throw new Error(
      'Proxy unavailable (last HTTP status ' +
        status +
        ', exit ' +
        child.exitCode +
        ') ' +
        (await readFile(log, 'utf8').catch(() => ''))
    )
  } catch (error) {
    await close()
    throw error
  }
}

/** A size-limited Fetch handler. With the memory-http preload this needs no TCP socket. */
export function proxyWithLimit(handler: (request: Request) => Response | Promise<Response>) {
  const proxy = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (request.body && (await request.clone().arrayBuffer()).byteLength > 1024 * 1024)
        return new Response(null, { status: 413 })
      return handler(request)
    }
  })
  return { url: proxy.url.origin, close: () => proxy.stop(true) }
}
