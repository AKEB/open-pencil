import { expect, test } from 'bun:test'

import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { withProxySSO } from '#cloud/runtime/node/proxy-sso'
import { createBetterAuthAdapter, parseCloudServerConfig } from '#cloud/server'

const origin = 'https://cloud.example.com'
const config = parseCloudServerConfig({
  deployment: 'self-hosted',
  publicURL: origin,
  databaseURL: 'postgresql://test:test@localhost/test',
  authSecret: 'proxy-sso-integration-test-secret-32-characters',
  enrollmentMode: 'open',
  s3Endpoint: 'https://objects.example.com',
  s3Region: 'us-east-1',
  s3Bucket: 'openpencil',
  s3AccessKeyId: 'access-key',
  s3SecretAccessKey: 'secret-key'
})

test('binds a proxy login to its Cloud account and keeps the sign-in endpoint private', async () => {
  const { database, close } = await createCloudTestDatabase()
  try {
    const auth = createBetterAuthAdapter(config, database, undefined, { proxySSO: true })
    if (!auth.signInFromProxy) throw new Error('Expected proxy SSO to be enabled')
    const site = withProxySSO(async () => new Response('device portal'), auth.signInFromProxy)
    const browser = (headers?: HeadersInit) =>
      site(new Request(`${origin}/auth/device`, { headers }))
    const identity = {
      'x-openpencil-sso-login': 'tester',
      'x-openpencil-sso-email': 'tester@example.com'
    }

    expect((await browser()).status).toBe(401)
    expect((await browser({ ...identity, 'x-openpencil-sso-login': 'tester, other' })).status).toBe(
      401
    )
    const response = await browser(identity)
    expect(response.status).toBe(200)
    const cookie = response.headers.getSetCookie().at(0)?.split(';')[0]
    if (!cookie) throw new Error('Expected a Cloud session cookie')
    expect(await auth.resolveSession(new Headers({ cookie }))).toMatchObject({
      email: 'tester@example.com',
      name: 'tester'
    })
    expect((await browser({ ...identity, cookie })).headers.getSetCookie()).toEqual([])
    expect((await browser({ ...identity, 'x-openpencil-sso-login': 'other' })).status).toBe(403)
    expect(
      (await browser({ ...identity, 'x-openpencil-sso-email': 'other@example.com' })).status
    ).toBe(403)
    const publicEndpoint = await auth.handler(
      new Request(`${origin}/api/auth/signInFromProxy`, { method: 'POST' })
    )
    expect(publicEndpoint.status).toBe(404)
  } finally {
    await close()
  }
})
