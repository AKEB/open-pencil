import { expect, test } from 'bun:test'

import { accountAuthenticationRequest } from '#cloud-tests/helpers/account-authentication'
import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { responseJSON } from '#cloud-tests/helpers/response'
import { withProxySSO } from '#cloud/runtime/node/proxy-sso'
import { createBetterAuthAdapter, parseCloudServerConfig } from '#cloud/server'
import * as v from 'valibot'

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
    const clientID = 'openpencil-desktop:proxy-sso-test'
    const issued = await auth.handler(
      accountAuthenticationRequest('/api/auth/device/code', { client_id: clientID })
    )
    const device = await responseJSON(
      issued,
      v.object({ user_code: v.string(), device_code: v.string() })
    )
    const inspected = await auth.handler(
      accountAuthenticationRequest(
        `/api/auth/device?user_code=${device.user_code}`,
        undefined,
        cookie
      )
    )
    expect(inspected.status).toBe(200)
    const approved = await auth.handler(
      accountAuthenticationRequest(
        '/api/auth/device/approve',
        { userCode: device.user_code },
        cookie
      )
    )
    expect(approved.status).toBe(200)
    const exchanged = await auth.handler(
      accountAuthenticationRequest('/api/auth/device/token', {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: device.device_code,
        client_id: clientID
      })
    )
    const token = await responseJSON(exchanged, v.object({ access_token: v.string() }))
    expect(
      await auth.resolveSession(new Headers({ Authorization: `Bearer ${token.access_token}` }))
    ).toMatchObject({ email: 'tester@example.com' })

    const publicEndpoint = await auth.handler(
      new Request(`${origin}/api/auth/signInFromProxy`, { method: 'POST' })
    )
    expect(publicEndpoint.status).toBe(404)
  } finally {
    await close()
  }
})
