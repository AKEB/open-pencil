import { execFileSync } from 'node:child_process'

import type { Plugin } from 'vite'

function revision() {
  const sha = process.env.CI_COMMIT_SHA || process.env.GITHUB_SHA
  if (sha && /^[a-f0-9]{7,64}$/i.test(sha)) return sha.slice(0, 8)
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .trim()
      .slice(0, 8)
  } catch {
    // Source archives and Docker contexts may not contain .git.
    return new Date().toISOString().slice(0, 19) + 'Z'
  }
}

export function buildInfoPlugin(version: string): Plugin {
  const build = revision()
  const source = JSON.stringify({ version, build })
  return {
    name: 'openpencil-build-info',
    config: () => ({ define: { __OPENPENCIL_BUILD__: JSON.stringify(build) } }),
    configureServer(server) {
      server.middlewares.use('/app-build.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        res.end(source)
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'app-build.json', source })
    }
  }
}
