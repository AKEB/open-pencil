// Isolated identity provider. These identities and keys live for one test only.
import assert from 'node:assert/strict'

import { accountAuthenticationRequest as request } from '#cloud-tests/helpers/account-authentication'
import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { pollCloudDeviceToken, requestCloudDeviceAuthorization } from '#cloud/client'
import { withProxySSO } from '#cloud/runtime/node/proxy-sso'
import { createBetterAuthAdapter, parseCloudServerConfig } from '#cloud/server'
import { chromium } from '@playwright/test'
import { createRemoteJWKSet, jwtVerify } from 'jose'

const issuer = 'http://127.0.0.1:29481'
const redirect = 'http://127.0.0.1:29482/callback'
const password = crypto.randomUUID(),
  secret = crypto.randomUUID()
const hash = await Bun.password.hash(password, { algorithm: 'bcrypt', cost: 10 })
const settings = {
  issuer,
  storage: { type: 'memory' },
  web: { http: '0.0.0.0:5556' },
  oauth2: { skipApprovalScreen: true },
  enablePasswordDB: true,
  staticPasswords: ['studio.test', 'outside.test', 'studio.test.outside.test'].map((domain, i) => ({
    email: 'editor@' + domain,
    username: 'editor' + i,
    userID: crypto.randomUUID(),
    hash
  })),
  staticClients: [{ id: 'pilot', name: 'Pilot', secret, redirectURIs: [redirect] }]
}
const name = 'studio-idp-' + crypto.randomUUID()
const provider = Bun.spawn(
  [
    'podman',
    'run',
    '--rm',
    '--pull=never',
    '--name',
    name,
    '-i',
    '-p',
    '127.0.0.1:29481:5556',
    '--entrypoint',
    '/bin/sh',
    'ghcr.io/dexidp/dex:v2.43.1',
    '-c',
    'cat > /tmp/pilot.yaml && exec /usr/local/bin/dex serve /tmp/pilot.yaml'
  ],
  { stdin: 'pipe', stdout: 'ignore', stderr: 'inherit' }
)
provider.stdin.write(JSON.stringify(settings))
provider.stdin.end()
let db, browser
try {
  for (let i = 0; i < 35; i++) {
    if (provider.exitCode !== null) throw new Error('Local provider stopped')
    if (
      await fetch(issuer + '/.well-known/openid-configuration', {
        signal: AbortSignal.timeout(1500)
      })
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
    await Bun.sleep(500)
  }
  const keys = createRemoteJWKSet(new URL(issuer + '/keys'))
  db = await createCloudTestDatabase()
  const config = parseCloudServerConfig({
    deployment: 'self-hosted',
    publicURL: 'https://cloud.example.com',
    databaseURL: 'postgresql://test:test@localhost/test',
    authSecret: crypto.randomUUID(),
    enrollmentMode: 'open',
    s3Endpoint: 'https://objects.example.com',
    s3Region: 'us-east-1',
    s3Bucket: 'test',
    s3AccessKeyId: 'test',
    s3SecretAccessKey: 'test'
  })
  const auth = createBetterAuthAdapter(config, db.database, undefined, { proxySSO: true })
  const gateway = withProxySSO(
    async (req) => new Response((await auth.resolveSession(req.headers))?.email),
    auth.signInFromProxy,
    'studio.test'
  )
  browser = await chromium.launch({ channel: 'chrome' })
  async function enter({ email }) {
    const page = await browser.newPage()
    page.setDefaultTimeout(9000)
    const state = crypto.randomUUID(),
      nonce = crypto.randomUUID()
    await page.route(redirect + '**', (route) =>
      route.fulfill({ contentType: 'text/html', body: 'Done' })
    )
    await page.goto(
      issuer +
        '/auth?' +
        new URLSearchParams({
          response_type: 'code',
          client_id: 'pilot',
          redirect_uri: redirect,
          scope: 'openid profile email',
          state,
          nonce
        })
    )
    await page.locator('input[name=login]').fill(email)
    await page.locator('input[name=password]').fill(password)
    await page.locator('button[type=submit]').first().click()
    await page.waitForURL(redirect + '**')
    const params = new URL(page.url()).searchParams
    assert.equal(params.get('state'), state)
    const token = await fetch(issuer + '/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: 'pilot',
        client_secret: secret,
        grant_type: 'authorization_code',
        redirect_uri: redirect,
        code: params.get('code')
      })
    })
    assert.equal(token.status, 200)
    const { payload } = await jwtVerify((await token.json()).id_token, keys, {
      issuer,
      audience: 'pilot'
    })
    assert.equal(payload.nonce, nonce)
    assert.equal(payload.email_verified, true)
    assert.equal(payload.email, email)
    await page.close()
    return gateway(
      request('/auth/device', undefined, undefined, {
        headers: { 'x-openpencil-sso-login': payload.name, 'x-openpencil-sso-email': payload.email }
      })
    )
  }
  const [staff, external, lookalike] = settings.staticPasswords
  for (const person of [external, lookalike]) assert.equal((await enter(person)).status, 403)
  const login = await enter(staff)
  assert.equal(await login.text(), staff.email)
  const cookie = login.headers.getSetCookie()[0].split(';')[0]
  const call = (path, body, session) =>
    auth.handler(
      request('/api/auth/' + path, body, session, {
        headers: { origin: 'https://cloud.example.com' }
      })
    )
  const discovery = { authURL: 'https://cloud.example.com/api/auth' }
  const transport = { fetch: (url, init) => auth.handler(new Request(url, init)) }
  const grant = await requestCloudDeviceAuthorization(discovery, 'pilot', transport)
  assert.equal(
    new URL(grant.verification_uri_complete).searchParams.get('user_code'),
    grant.user_code
  )
  assert.equal((await call('device?user_code=' + grant.user_code, undefined, cookie)).status, 200)
  assert.equal((await call('device/approve', { userCode: grant.user_code }, cookie)).status, 200)
  const device = await pollCloudDeviceToken(discovery, 'pilot', grant, transport)
  const bearer = new Headers({ authorization: 'Bearer ' + device.access_token })
  assert.equal((await auth.resolveSession(bearer)).email, staff.email)
  assert.equal((await call('sign-out', {}, cookie)).status, 200)
  assert.ok(!(await auth.resolveSession(new Headers({ cookie }))))
  await auth.handler(
    request('/api/auth/sign-out', {}, undefined, { headers: Object.fromEntries(bearer) })
  )
  assert.ok(!(await auth.resolveSession(bearer)))
  assert.ok((await call('sign-in/email', { email: staff.email, password })).status >= 400)
  assert.equal(await (await enter(staff)).text(), staff.email)
  if (process.argv.includes('--native'))
    await (await import('./desktop-idp.mjs')).desktopPilot({ auth, request, call, enter, staff })
  console.warn(
    'PASS Dex: employee and two rejected domains, device exchange, both sign-outs, password denied, login again'
  )
} finally {
  await browser?.close()
  await db?.close()
  if (provider.exitCode === null)
    await Bun.spawn(['podman', 'stop', '-t', '3', name], { stdout: 'ignore' }).exited
  await provider.exited
}
