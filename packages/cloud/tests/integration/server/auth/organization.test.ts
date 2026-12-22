import { expect, test } from 'bun:test'

import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { fixtureHTTP } from '#cloud-tests/helpers/fixture-http'
import { createMemoryObjectStore } from '#cloud-tests/helpers/objects'
import { connectTestClient, until } from '#cloud-tests/helpers/relay'
import { scimDirectory } from '#cloud/runtime/node/scim'
import {
  createCollaborationRelay,
  createCollaborationTicketService,
  createCollaborationStateStore,
  createDocumentSharingService,
  relayDocumentLookups,
  createDefaultCloudPolicy,
  createBetterAuthAdapter,
  parseCloudServerConfig
} from '#cloud/server'
import {
  validateTeams,
  defaultTeams,
  assignDefaultTeam,
  importDirectory
} from '#cloud/server/auth/directory'

import { expectDefined } from '@open-pencil/test-support/assert'

const config = parseCloudServerConfig({
  deployment: 'self-hosted',
  publicURL: 'https://cloud.example.com',
  databaseURL: 'postgresql://test:test@localhost/test',
  authSecret: 'directory-acceptance-secret-at-least-32-characters',
  enrollmentMode: 'open',
  s3Endpoint: 'https://objects.example.com',
  s3Region: 'us-east-1',
  s3Bucket: 'openpencil',
  s3AccessKeyId: 'test',
  s3SecretAccessKey: 'test-secret'
})

test('a new employee joins only their default team, and removing them sticks through another login', async () => {
  const { database, close } = await createCloudTestDatabase()
  try {
    const id = crypto.randomUUID()
    await database
      .insertInto('workspace')
      .values({ id, name: 'Studio', slug: 'studio', createdBy: 'lead', ownerId: 'lead' })
      .execute()
    const source = JSON.stringify([{ domain: 'studio.example', workspaceId: id }])
    expect(() => defaultTeams(source, ['example'])).toThrow()
    expect(() => defaultTeams(source, undefined)).toThrow()
    const teams = defaultTeams(source, ['studio.example'])
    await validateTeams(database, teams)
    await expect(
      validateTeams(database, new Map([['studio.example', crypto.randomUUID()]]))
    ).rejects.toThrow('Unknown default workspace')
    const auth = createBetterAuthAdapter(
      parseCloudServerConfig({ ...config, auditAccess: true }),
      database,
      undefined,
      {
        proxySSO: true,
        onProxyCreated: assignDefaultTeam(database, teams)
      }
    )
    const login = expectDefined(auth.signInFromProxy)
    const enter = (loginName: string, domain: string) =>
      login(new Headers(), { login: loginName, email: loginName + '@' + domain })
    expect((await enter('visitor', 'other.studio.example')).ok).toBe(true)
    const members = () => database.selectFrom('workspaceMember').selectAll().execute()
    expect(await members()).toHaveLength(0)
    expect((await enter('artist', 'studio.example')).ok).toBe(true)
    expect((await enter('artist', 'studio.example')).ok).toBe(true)
    expect(await members()).toMatchObject([{ workspaceId: id, role: 'viewer' }])
    const sessions = await database
      .selectFrom('adminAuditEvent')
      .selectAll()
      .where('action', '=', 'session.proxy-issued')
      .execute()
    expect(sessions).toHaveLength(3)
    expect(new Set(sessions.map((s) => s.actorUserId)).size).toBe(2)
    expect(JSON.stringify(sessions)).not.toContain('studio.example')
    await database.deleteFrom('workspaceMember').where('workspaceId', '=', id).execute()
    expect((await enter('artist', 'studio.example')).ok).toBe(true)
    expect(await members()).toHaveLength(0)
  } finally {
    await close()
  }
})

test('directory preview, move, duplicate delivery, wrong person and offboarding never leave half an assignment', async () => {
  const { database, close } = await createCloudTestDatabase()
  try {
    const a = crypto.randomUUID(),
      b = crypto.randomUUID()
    for (const id of [a, b])
      await database
        .insertInto('workspace')
        .values({ id, name: id, slug: id, createdBy: 'lead', ownerId: 'lead' })
        .execute()
    const auth = createBetterAuthAdapter(config, database, undefined, { proxySSO: true })
    const identity = { login: 'ada', email: 'ada@studio.example' }
    const login = () => expectDefined(auth.signInFromProxy)(new Headers(), identity)
    const cookie = expectDefined((await login()).headers.getSetCookie().at(0)?.split(';')[0])
    const session = () => auth.resolveSession(new Headers({ cookie }))
    const { userId } = expectDefined(await session())
    const mappings = [
      { value: 'design', workspaceId: a, role: 'editor' },
      { value: 'iOS', workspaceId: b, role: 'viewer' }
    ]
    const person = {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: 'ada',
      emails: [{ value: identity.email, primary: true }],
      active: true,
      roles: [{ value: 'design' }]
    }
    const feed = (...resources: unknown[]) => ({
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: resources.length,
      Resources: resources
    })
    const apply = (...resources: unknown[]) =>
      importDirectory(database, mappings, feed(...resources), true)
    const teams = () =>
      database
        .selectFrom('workspaceMember')
        .select(['workspaceId', 'role'])
        .where('userId', '=', userId)
        .execute()
    expect(await importDirectory(database, mappings, feed(person), false)).toMatchObject({
      changes: 1
    })
    expect(await teams()).toHaveLength(0)
    await expect(
      importDirectory(database, mappings, feed(person), true, ['other.example'])
    ).rejects.toThrow()
    expect(await teams()).toHaveLength(0)
    await apply(person)
    expect(await teams()).toEqual([{ workspaceId: a, role: 'editor' }])
    const transfer = { ...person, roles: [{ value: 'iOS' }] }
    await expect(apply(transfer, { ...person, userName: 'other' })).rejects.toThrow()
    expect(await teams()).toEqual([{ workspaceId: a, role: 'editor' }])
    await expect(
      apply({ ...transfer, emails: [{ value: 'ada@other.example', primary: true }] })
    ).rejects.toThrow()
    await expect(apply({ ...transfer, roles: [{ value: 'unknown' }] })).rejects.toThrow()
    await expect(apply({ ...transfer, roles: undefined })).rejects.toThrow()
    await apply(transfer)
    expect(await teams()).toEqual([{ workspaceId: b, role: 'viewer' }])
    expect(await apply(transfer)).toMatchObject({ changes: 0 })
    expect(await session()).not.toBeNull()
    const offboard = { ...person, active: false, roles: [] }
    await apply(offboard)
    expect(await session()).toBeNull()
    expect((await login()).status).toBe(403)
    expect(await teams()).toEqual([])
    expect(await apply(offboard)).toMatchObject({ changes: 0 })
    await apply(person)
    expect(await session()).toBeNull()
    expect((await login()).ok).toBe(true)
    expect(await teams()).toEqual([{ workspaceId: a, role: 'editor' }])
    expect(await database.selectFrom('adminAuditEvent').selectAll().execute()).toHaveLength(4)
    await database
      .updateTable('workspaceMember')
      .set({ role: 'admin' })
      .where('userId', '=', userId)
      .execute()
    await expect(apply(offboard)).rejects.toThrow()
    expect(await teams()).toEqual([{ workspaceId: a, role: 'admin' }])
  } finally {
    await close()
  }
})

test('an IdP moves a signed-in employee between managed groups, retries safely and revokes both devices', async () => {
  const { database, close } = await createCloudTestDatabase()
  const key = crypto.randomUUID()
  let current: string = key
  const a = crypto.randomUUID(),
    b = crypto.randomUUID()
  let stop: (() => Promise<void>) | undefined
  try {
    for (const id of [a, b])
      await database
        .insertInto('workspace')
        .values({ id, name: id, slug: id, createdBy: 'lead', ownerId: 'lead' })
        .execute()
    const auth = createBetterAuthAdapter(config, database, undefined, { proxySSO: true })
    async function login(name = 'ada', domain = 'studio.example') {
      const response = await expectDefined(auth.signInFromProxy)(new Headers(), {
        login: name,
        email: name + '@' + domain
      })
      const cookie = expectDefined(response.headers.getSetCookie().at(0)?.split(';')[0])
      return new Headers({ cookie })
    }
    const first = await login(),
      second = await login()
    expect(first.get('cookie')).not.toBe(second.get('cookie'))
    const { userId } = expectDefined(await auth.resolveSession(first))
    expect((await auth.resolveSession(second))?.userId).toBe(userId)
    const other = await login('eve', 'outside.example')
    const roles = [
      { workspaceId: a, value: 'design', role: 'editor' },
      { workspaceId: b, value: 'ios', role: 'viewer' }
    ]
    const app = scimDirectory(database, roles, ['studio.example'], async () => current)
    const server = await fixtureHTTP(app)
    stop = server.close
    const call = (path: string, body?: unknown, token = current) =>
      server.request('/scim/v2/' + path, {
        method: body ? 'PATCH' : 'GET',
        headers: { authorization: 'Bearer ' + token, 'Content-Type': 'application/scim+json' },
        body: body ? JSON.stringify(body) : undefined
      })
    const patch = (path: string, value: unknown, op = 'replace') => ({
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op, path, value }]
    })
    const endpoint = 'Users/' + userId
    expect((await call(endpoint, undefined, 'invalid')).status).toBe(401)
    expect(
      (await call('Users/' + expectDefined(await auth.resolveSession(other)).userId)).status
    ).toBe(404)
    const search = await call('Users?filter=' + encodeURIComponent('userName eq "ada"'))
    expect(await search.json()).toMatchObject({
      totalResults: 1,
      Resources: [{ id: userId, active: true }]
    })
    const add = patch('members', [{ value: userId }], 'add')
    const members = () =>
      database
        .selectFrom('workspaceMember')
        .select(['workspaceId', 'role'])
        .where('userId', '=', userId)
        .execute()
    expect((await call('Groups/' + a, add)).status).toBe(204)
    expect(await members()).toEqual([{ workspaceId: a, role: 'editor' }])
    expect(
      (await call(endpoint, patch('roles', [{ value: 'ios' }, { value: 'admin' }]))).status
    ).toBe(400)
    expect(await members()).toEqual([{ workspaceId: a, role: 'editor' }])
    const filter = encodeURIComponent('displayName eq "design"')
    expect(await (await call('Groups?filter=' + filter)).json()).toMatchObject({
      totalResults: 1,
      Resources: [{ id: a, members: [{ value: userId }] }]
    })
    expect(await (await call('Groups?startIndex=2&count=1')).json()).toMatchObject({
      totalResults: 2,
      startIndex: 2,
      itemsPerPage: 1,
      Resources: [{ id: b, members: [] }]
    })
    expect((await call('Groups?filter=invalid')).status).toBe(400)
    expect((await call('Groups?count=-1')).status).toBe(400)
    expect((await call('Groups', undefined, 'bad')).status).toBe(401)
    const move = patch('roles', [{ value: 'ios' }])
    for (let i = 0; i < 2; i++) expect((await call(endpoint, move)).status).toBe(204)
    expect(await members()).toEqual([{ workspaceId: b, role: 'viewer' }])
    current = crypto.randomUUID()
    expect((await call(endpoint, undefined, key)).status).toBe(401)
    expect(await (await call('Groups/' + b)).json()).toMatchObject({ members: [{ value: userId }] })
    const { token } = await auth.createAccessToken(first, {
      name: 'Exporter',
      access: 'read',
      expiresInDays: 30
    })
    const headers = new Headers({ authorization: 'Bearer ' + token })
    expect((await auth.resolveAccessToken(headers))?.userId).toBe(userId)
    const doc = crypto.randomUUID()
    await database
      .insertInto('workspaceMember')
      .values({ workspaceId: b, userId: 'lead', role: 'admin' })
      .execute()
    await database
      .insertInto('document')
      .values({ id: doc, name: 'Review', workspaceId: b, createdBy: userId })
      .execute()
    const sharing = createDocumentSharingService(database)
    const link = await sharing.createShare('lead', doc, { permission: 'view' })
    const { authSecret } = config
    const tickets = createCollaborationTicketService({
      database,
      authSecret,
      sharing,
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
      const join = (token: string) => {
        const tab = connectTestClient((socket) => hub.connect(socket))
        tab.send({ type: 'auth', token })
        return tab
      }
      const devices = await Promise.all(
        [first, second].map(async (session) =>
          tickets.issueUserTicket(expectDefined(await auth.resolveSession(session)), doc)
        )
      )
      const visitor = {
        secret: link.secret,
        guestName: 'External',
        guestId: 'guest-contractor-009'
      }
      const guest = await tickets.issueShareTicket(link.share.id, visitor)
      const clients = [...devices, guest].map((t) => join(t.token))
      await until(() => clients.every((c) => !!c.peerId()))
      for (let i = 0; i < 2; i++)
        expect((await call(endpoint, patch('active', false))).status).toBe(204)
      await hub.recheckAccess()
      expect(clients.every((c) => !!c.closed)).toBe(true)
      expect(await auth.resolveAccessToken(headers)).toBeNull()
      await expect(tickets.issueShareTicket(link.share.id, visitor)).rejects.toThrow()
      for (const issued of [...devices, guest]) {
        const stale = join(issued.token)
        await until(() => !!stale.closed)
        expect(stale.peerId()).toBeFalsy()
      }
    } finally {
      await hub.close()
    }
    expect(await members()).toEqual([])
    for (const device of [first, second]) expect(await auth.resolveSession(device)).toBeNull()
    expect(await auth.resolveSession(other)).not.toBeNull()
    expect((await call('Groups/' + b, add)).status).toBe(409)
    expect(
      await database
        .selectFrom('adminAuditEvent')
        .select('id')
        .where('action', '=', 'directory.synchronized')
        .execute()
    ).toHaveLength(3)
  } finally {
    await stop?.()
    await close()
  }
})

test('a directory operator proves domain control, reviews conflicts and brings only explicitly selected existing employees into the workspace once', async () => {
  const { database, close } = await createCloudTestDatabase()
  const workspaceId = crypto.randomUUID(),
    key = crypto.randomUUID()
  try {
    await database
      .insertInto('workspace')
      .values({
        id: workspaceId,
        name: 'Studio',
        slug: 'studio',
        createdBy: 'lead',
        ownerId: 'lead'
      })
      .execute()
    const auth = createBetterAuthAdapter(config, database, undefined, { proxySSO: true })
    const login = async (name: string, domain = 'studio.example') => {
      const response = await expectDefined(auth.signInFromProxy)(new Headers(), {
        login: name,
        email: name + '@' + domain
      })
      const cookie = expectDefined(response.headers.getSetCookie().at(0)?.split(';')[0])
      return expectDefined(await auth.resolveSession(new Headers({ cookie }))).userId
    }
    const ada = await login('ada'),
      admin = await login('lead'),
      outsider = await login('outside', 'external.example'),
      other = await login('reviewer')
    await database
      .insertInto('workspaceMember')
      .values({ userId: admin, workspaceId, role: 'admin' })
      .execute()
    let dns: string[][] = []
    const app = scimDirectory(
      database,
      [{ value: 'design', workspaceId, role: 'editor' }],
      ['studio.example'],
      async () => key,
      async (name) => {
        expect(name).toBe('_mglabs-claim.studio.example')
        return dns
      }
    )
    const post = (data: unknown, token: string = key) =>
      app(
        new Request('http://localhost/scim/v2/DomainClaims', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
          body: JSON.stringify(data)
        })
      )
    const input = { domain: 'studio.example', workspaceId, action: 'challenge' }
    expect((await post(input, 'invalid')).ok).toBe(false)
    expect((await post({ ...input, domain: 'external.example' })).status).toBe(404)
    const challenge = await (await post(input)).json()
    const review = { ...input, action: 'review', id: challenge.id }
    expect((await post(review)).status).toBe(409)
    dns = [[challenge.value.slice(0, 20), challenge.value.slice(20)]]
    const result = await (await post(review)).json()
    expect(result.candidates.map((row: { id: string }) => row.id).sort()).toEqual(
      [ada, other].sort()
    )
    expect(result.conflicts).toEqual([admin])
    const apply = { ...review, action: 'apply', users: [ada] }
    for (const bad of [admin, outsider])
      expect((await post({ ...apply, users: [ada, bad] })).status).toBe(409)
    const members = () =>
      database
        .selectFrom('workspaceMember')
        .select(['userId', 'role'])
        .where('workspaceId', '=', workspaceId)
        .execute()
    expect(await members()).toEqual([{ userId: admin, role: 'admin' }])
    const record = dns
    dns = []
    expect((await post(apply)).status).toBe(409)
    dns = record
    const attempts = await Promise.all([post(apply), post(apply)])
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await members()).toContainEqual({ userId: ada, role: 'viewer' })
    expect(await members()).toHaveLength(2)
    const events = await database
      .selectFrom('adminAuditEvent')
      .selectAll()
      .where('action', '=', 'directory.domain-joined')
      .execute()
    expect(events).toHaveLength(1)
    expect(JSON.stringify(events)).not.toContain(challenge.value)
  } finally {
    await close()
  }
}, 30000)

test('HR provisions an editor before first SSO, transfers and disables them without recycling identities', async () => {
  const { database, close } = await createCloudTestDatabase()
  try {
    const workspaceId = crypto.randomUUID()
    await database
      .insertInto('workspace')
      .values({ id: workspaceId, name: 'Team', slug: 'staff', createdBy: 'lead', ownerId: 'lead' })
      .execute()
    const secret = 'secret-for-directory-operator-0123456789'
    const app = scimDirectory(
      database,
      [{ workspaceId, value: 'studio', role: 'editor', viewerValue: 'review' }],
      ['studio.example'],
      async () => secret
    )
    const send = (path: string, data: unknown) =>
      app(
        new Request('http://localhost/scim/v2/Users' + path, {
          method: path ? 'PATCH' : 'POST',
          headers: { authorization: 'Bearer ' + secret, 'Content-Type': 'application/scim+json' },
          body: JSON.stringify(data)
        })
      )
    const hire = {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: 'new',
      active: true,
      emails: [{ primary: true, value: 'new@studio.example' }],
      roles: [{ value: 'studio' }]
    }
    expect((await send('', { ...hire, roles: [{ value: 'admin' }] })).status).toBe(409)
    expect(await database.selectFrom('user').select('id').execute()).toHaveLength(0)
    const response = await send('', hire)
    expect(response.status).toBe(201)
    expect((await send('', hire)).status).toBe(409)
    expect((await send('', { ...hire, userName: 'alias' })).status).toBe(409)
    const auth = createBetterAuthAdapter(config, database, undefined, { proxySSO: true })
    const enter = () =>
      expectDefined(auth.signInFromProxy)(new Headers(), {
        login: 'new',
        email: 'new@studio.example'
      })
    const session = await enter()
    const cookie = expectDefined(session.headers.getSetCookie().at(0)?.split(';')[0])
    const headers = new Headers({ cookie })
    const id = expectDefined(await auth.resolveSession(headers)).userId
    expect(await response.json()).toMatchObject({ id, roles: hire.roles })
    const patch = (path: string, value: unknown) =>
      send('/' + id, {
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'replace', path, value }]
      })
    const memberships = () =>
      database.selectFrom('workspaceMember').select('role').where('userId', '=', id).execute()
    expect((await patch('roles', [{ value: 'studio' }, { value: 'review' }])).status).toBe(409)
    expect(await memberships()).toEqual([{ role: 'editor' }])
    for (let i = 0; i < 2; i++) {
      expect((await patch('roles', [{ value: 'review' }])).ok).toBe(true)
      expect(await memberships()).toEqual([{ role: 'viewer' }])
    }
    expect((await patch('roles', [])).ok).toBe(true)
    expect(
      await database.selectFrom('workspaceMember').select('role').where('userId', '=', id).execute()
    ).toHaveLength(0)
    expect((await patch('active', false)).ok).toBe(true)
    expect(await auth.resolveSession(headers)).toBeFalsy()
    expect((await enter()).ok).toBe(false)
  } finally {
    await close()
  }
})

test('an IdP discovers a hire, transfers them with one pathless change, replays delivery and ends both SSO sessions', async () => {
  const { database, close } = await createCloudTestDatabase()
  const teams = ['design', 'delivery'].map((value) => ({
    value,
    role: value === 'design' ? 'editor' : 'viewer',
    workspaceId: crypto.randomUUID()
  }))
  const key = crypto.randomUUID()
  try {
    for (const { workspaceId: id, value } of teams)
      await database
        .insertInto('workspace')
        .values({ id, name: value, slug: value, createdBy: 'lead', ownerId: 'lead' })
        .execute()
    const directory = scimDirectory(database, teams, ['studio.example'], async () => key)
    const request = (path: string, method = 'GET', data?: unknown) => {
      const init: RequestInit = {
        method,
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/scim+json' }
      }
      if (data) init.body = JSON.stringify(data)
      return directory(new Request('https://idp.test/scim/v2/' + path, init))
    }
    const lookup = 'Users?filter=' + encodeURIComponent('userName eq "sara"')
    expect(await (await request(lookup)).json()).toMatchObject({ totalResults: 0 })
    const email = 'sara@studio.example'
    const response = await request('Users', 'POST', {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: 'sara',
      active: true,
      emails: [{ primary: true, value: email }],
      roles: [{ value: 'design' }]
    })
    expect(response.status).toBe(201)
    const url = expectDefined(response.headers.get('location')).slice('/scim/v2/'.length)
    expect(await (await request(lookup + '&count=0')).json()).toMatchObject({
      totalResults: 1,
      itemsPerPage: 0,
      Resources: []
    })
    const auth = createBetterAuthAdapter(config, database, undefined, { proxySSO: true })
    const enter = () => expectDefined(auth.signInFromProxy)(new Headers(), { login: 'sara', email })
    const device = async () =>
      new Headers({
        cookie: expectDefined((await enter()).headers.getSetCookie()[0]?.split(';')[0])
      })
    const sessions = [await device(), await device()] as const
    const replace = (value: unknown) =>
      request(url, 'PATCH', {
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'Replace', value }]
      })
    expect((await replace({ active: false, unmanaged: 'ignored' })).status).toBe(400)
    for (let i = 0; i < 2; i++)
      expect((await replace({ roles: [{ value: 'delivery' }] })).status).toBe(204)
    const id = expectDefined(await auth.resolveSession(sessions[0])).userId
    const memberships = () =>
      database
        .selectFrom('workspaceMember')
        .select(['workspaceId', 'role'])
        .where('userId', '=', id)
        .execute()
    expect(await memberships()).toEqual([
      { workspaceId: expectDefined(teams[1]).workspaceId, role: 'viewer' }
    ])
    for (const login of sessions) expect((await auth.resolveSession(login))?.userId).toBe(id)
    expect((await replace({ active: false })).status).toBe(204)
    expect(await memberships()).toEqual([])
    for (const login of sessions) expect(await auth.resolveSession(login)).toBeFalsy()
    expect((await enter()).ok).toBe(false)
  } finally {
    await close()
  }
})
