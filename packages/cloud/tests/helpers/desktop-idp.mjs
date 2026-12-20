import assert from 'node:assert/strict'
import { resolve } from 'node:path'

// A loopback transport for the native-test WebView, never a public SSO endpoint.
export async function desktopPilot({ auth, request, call, enter, staff }) {
  const used = new Set()
  let signedOut = 0
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 29485,
    async fetch(req) {
      const origin = req.headers.get('origin')
      if (origin !== 'tauri://localhost') {
        console.warn('Unexpected WebView origin', origin)
        return new Response(null, { status: 403 })
      }
      const headers = {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': 'authorization, content-type',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Content-Type': 'application/json'
      }
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
      const path = new URL(req.url).pathname.slice('/api/auth/'.length)
      if (req.method !== 'POST' || !['device/code', 'device/token', 'sign-out'].includes(path))
        return new Response(null, { status: 403 })
      if (path === 'sign-out') {
        const bearer = { authorization: req.headers.get('authorization') }
        assert.equal((await auth.resolveSession(new Headers(bearer))).email, staff.email)
        const response = await auth.handler(
          request('/api/auth/sign-out', {}, undefined, { headers: bearer })
        )
        assert.equal(response.status, 200)
        assert.ok(!(await auth.resolveSession(new Headers(bearer))))
        signedOut++
        return Response.json({ ok: true }, { headers })
      }
      const response = await call(path, await req.json())
      const data = await response.json()
      if (path === 'device/code') {
        assert.equal(response.status, 200)
        const session = await enter(staff)
        const cookie = session.headers.getSetCookie()[0].split(';')[0]
        assert.ok(!used.has(data.user_code))
        used.add(data.user_code)
        assert.equal(
          (await call('device?user_code=' + data.user_code, undefined, cookie)).status,
          200
        )
        assert.equal(
          (await call('device/approve', { userCode: data.user_code }, cookie)).status,
          200
        )
        assert.equal((await call('sign-out', {}, cookie)).status, 200)
      }
      return Response.json(data, { status: response.status, headers })
    }
  })
  try {
    const runner = Bun.spawn(
      ['node_modules/.bin/wdio', 'run', 'wdio.conf.ts', '--spec', 'mglabs/acceptance/sso.spec.ts'],
      {
        env: { ...process.env, MGLABS_NATIVE_PILOT: '1' },
        cwd: resolve(process.cwd(), '..', '..'),
        stdout: 'inherit',
        stderr: 'inherit'
      }
    )
    assert.equal(await runner.exited, 0)
    assert.equal(signedOut, 2)
    assert.equal(used.size, 2)
    console.warn('PASS Tauri WebView, two Dex approvals, two native and browser sign-outs')
  } finally {
    server.stop(true)
  }
}
