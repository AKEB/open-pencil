import { expect, test } from 'bun:test'

import { accountAuthenticationRequest } from '#cloud-tests/helpers/account-authentication'
import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { createMemoryObjectStore } from '#cloud-tests/helpers/objects'
import { connectTestClient, until } from '#cloud-tests/helpers/relay'
import { responseJSON } from '#cloud-tests/helpers/response'
import { withProxySSO } from '#cloud/runtime/node/proxy-sso'
import { applySessionPolicy, sessionPolicy } from '#cloud/runtime/node/session-policy'
import {
  createBetterAuthAdapter,
  parseCloudServerConfig,
  createCollaborationRelay,
  createDefaultCloudPolicy,
  relayDocumentLookups,
  createCollaborationStateStore,
  createCollaborationTicketService,
  createDocumentSharingService
} from '#cloud/server'
import * as v from 'valibot'

import { expectDefined } from '@open-pencil/test-support/assert'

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
    const desktopHeaders = new Headers({ Authorization: 'Bearer ' + token.access_token })
    const desktop = expectDefined(await auth.resolveSession(desktopHeaders))
    const web = expectDefined(await auth.resolveSession(new Headers({ cookie })))
    const documentId = crypto.randomUUID()
    const workspaceId = crypto.randomUUID()
    const userId = web.userId
    await database
      .insertInto('workspace')
      .values({
        id: workspaceId,
        name: 'Studio',
        slug: 'studio',
        createdBy: userId,
        ownerId: userId
      })
      .execute()
    await database
      .insertInto('workspaceMember')
      .values({ workspaceId, userId, role: 'admin' })
      .execute()
    await database
      .insertInto('document')
      .values({ id: documentId, workspaceId, createdBy: userId, name: 'Checkout' })
      .execute()
    const authSecret = config.authSecret
    const tickets = createCollaborationTicketService({
      database,
      authSecret,
      sharing: createDocumentSharingService(database),
      relayURL: 'wss://cloud.example.com/relay'
    })
    const hub = createCollaborationRelay({
      authSecret,
      store: createCollaborationStateStore(database, createMemoryObjectStore().store),
      maximumMessageBytes: 1048576,
      maximumConnectionsPerRoom: 10,
      ...relayDocumentLookups(database, createDefaultCloudPolicy(), 'self-hosted')
    })
    try {
      const author = connectTestClient((socket) => hub.connect(socket))
      const reviewer = connectTestClient((socket) => hub.connect(socket))
      const webTicket = await tickets.issueUserTicket(web, documentId)
      author.send({ type: 'auth', token: webTicket.token })
      reviewer.send({
        type: 'auth',
        token: (await tickets.issueUserTicket(desktop, documentId)).token
      })
      await until(() => !!author.peerId() && !!reviewer.peerId())
      await database
        .updateTable('session')
        .set({ updatedAt: new Date(Date.now() - 120000) })
        .where('token', '!=', token.access_token)
        .execute()
      await applySessionPolicy(database, sessionPolicy({ OPENPENCIL_SESSION_IDLE_SECONDS: '60' }))
      await hub.recheckAccess()
      expect(author.closed).not.toBeNull()
      expect(reviewer.closed).toBeNull()
      expect(await auth.resolveSession(new Headers({ cookie }))).toBeNull()
      expect(await auth.resolveSession(desktopHeaders)).not.toBeNull()
      const replay = connectTestClient((socket) => hub.connect(socket))
      replay.send({ type: 'auth', token: webTicket.token })
      await until(() => !!replay.closed)
      expect(replay.peerId()).toBeUndefined()
      await applySessionPolicy(
        database,
        sessionPolicy({
          OPENPENCIL_PROXY_SSO: 'on',
          OPENPENCIL_PROXY_SSO_DOMAINS: 'studio.example.com'
        })
      )
      await hub.recheckAccess()
      expect(reviewer.closed).not.toBeNull()
      expect(await auth.resolveSession(desktopHeaders)).toBeNull()
      expect(await database.selectFrom('document').selectAll().execute()).toHaveLength(1)
    } finally {
      await hub.close()
    }
  } finally {
    await close()
  }
})

test('a second employee taking over the device portal never sees the previous employee on the first request', async () => {
  const { database, close } = await createCloudTestDatabase()
  try {
    const auth = createBetterAuthAdapter(config, database, undefined, { proxySSO: true })
    const site = withProxySSO(
      async (req) => {
        expect(req.headers.get('authorization')).toBeNull()
        expect(req.headers.get('x-openpencil-sso-email')).toBeNull()
        return new Response((await auth.resolveSession(req.headers))?.email)
      },
      expectDefined(auth.signInFromProxy),
      'example.com'
    )
    const open = (name: string, cookie = '') =>
      site(
        new Request(origin + '/auth/device', {
          headers: {
            cookie,
            authorization: 'Bearer old-session',
            'x-openpencil-sso-login': name,
            'x-openpencil-sso-email': name + '@example.com'
          }
        })
      )
    const alice = await open('alice')
    expect(await alice.text()).toBe('alice@example.com')
    const previous = alice.headers
      .getSetCookie()
      .map((item) => item.split(';')[0])
      .join('; ')
    expect(await (await open('bob', previous)).text()).toBe('bob@example.com')
  } finally {
    await close()
  }
})

test('company SSO restricts new logins to exact approved domains before account creation', async () => {
  const { database, close } = await createCloudTestDatabase()
  try {
    const auth = createBetterAuthAdapter(config, database, undefined, { proxySSO: true })
    const sign = expectDefined(auth.signInFromProxy)
    const page = async () => new Response('editor')
    for (const invalid of ['', 'example.com,', '*.example.com', '@example.com'])
      expect(() => withProxySSO(page, sign, invalid)).toThrow()
    const site = withProxySSO(page, sign, 'Studio.Example, example.com')
    const open = (email: string) =>
      site(
        new Request(origin + '/documents/demo', {
          headers: { 'x-openpencil-sso-login': 'newperson', 'x-openpencil-sso-email': email }
        })
      )
    for (const domain of ['example.com.invalid', 'notexample.com', 'guest.example.com']) {
      const response = await open('newperson@' + domain)
      expect(response.status).toBe(403)
      expect(response.headers.has('Set-Cookie')).toBe(false)
    }
    expect((await open('newperson@EXAMPLE.COM')).status).toBe(200)
  } finally {
    await close()
  }
})

test('invalid idle limits never silently turn off enterprise session expiry', () => {
  for (const value of ['', '0', '59', '61.5', 'Infinity', '604801'])
    expect(() => sessionPolicy({ OPENPENCIL_SESSION_IDLE_SECONDS: value })).toThrow()
  expect(sessionPolicy({})).toEqual({})
})

test('an active designer gets a fresh idle interval with the same browser cookie but an expired session stays expired', async () => {
  const { database, close } = await createCloudTestDatabase()
  try {
    const auth = createBetterAuthAdapter(config, database, undefined, {
      proxySSO: true,
      idleSeconds: 120
    })
    const response = await expectDefined(auth.signInFromProxy)(new Headers(), {
      login: 'design',
      email: 'design@example.com'
    })
    const cookie = expectDefined(response.headers.getSetCookie().at(0)?.split(';')[0])
    const check = () => auth.resolveSession(new Headers({ cookie }))
    const remaining = async () =>
      new Date(
        (await database.selectFrom('session').select('expiresAt').executeTakeFirstOrThrow())
          .expiresAt
      ).getTime() - Date.now()
    expect(await remaining()).toBeLessThanOrEqual(120000)
    await database
      .updateTable('session')
      .set({ expiresAt: new Date(Date.now() + 2000) })
      .execute()
    expect(await check()).toMatchObject({ email: 'design@example.com' })
    expect(await remaining()).toBeGreaterThan(110000)
    expect(await remaining()).toBeLessThanOrEqual(120000)
    await database
      .updateTable('session')
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .execute()
    expect(await check()).toBeNull()
  } finally {
    await close()
  }
})
