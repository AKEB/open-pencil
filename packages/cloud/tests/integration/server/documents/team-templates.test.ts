import { test, expect } from 'bun:test'

import { accountSeats } from '#cloud/server/billing'

import { expectDefined } from '@open-pencil/test-support/assert'

import { actor, testApp } from './publication-context'

test('team copies a workshop and a generation brief across documents, rejects stale edits and loses access on removal', async () => {
  const ctx = await testApp()
  try {
    const create = async (name: string) =>
      (await ctx.api.documents.create({ params: { workspaceId: ctx.workspaceId }, body: { name } }))
        .document.id
    const a = await create('Private customer work'),
      b = await create('New brief')
    const path = (file: string, kind: string) => '/api/v1/documents/' + file + '/templates/' + kind
    const save = (file: string, kind: string, input: unknown) =>
      ctx.app.request(path(file, kind), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input)
      })
    const list = async (file: string, kind: string) =>
      (await ctx.app.request(path(file, kind))).json()
    const member = { userId: 'bob', name: 'Bob', email: 'bob@example.org' }
    const db = ctx.runtime.database
    await db
      .insertInto('workspaceMember')
      .values({ workspaceId: ctx.workspaceId, userId: 'bob', role: 'viewer' })
      .execute()
    for (const kind of [
      'board',
      'formPrompt',
      'copy',
      'motionRules',
      'brandLayout',
      'inspector',
      'campaignLayout',
      'campaignCopy'
    ]) {
      const defaults: Record<string, string> = {
        inspector: JSON.stringify({
          version: 1,
          permission: 'inspect.selection',
          fields: ['width']
        }),
        formPrompt: 'Draft a booking flow'
      }
      const contentText = defaults[kind] ?? 'Team standard'
      const original = {
        name: 'Planning',
        content:
          kind === 'campaignLayout'
            ? JSON.stringify({
                version: 1,
                style: 'paper',
                brand: 'NEWS',
                title: 'Summer',
                action: 'Subscribe'
              })
            : contentText,
        revision: null
      }
      if (kind === 'formPrompt') {
        for (const content of [
          'Contact client@example.net',
          'api_key: example',
          'Bearer synthetic',
          'Пример +7 (555) 555-55-55',
          '{"answers":["test"]}'
        ]) {
          expect((await save(a, kind, { ...original, content })).status).toBe(400)
        }
        expect((await save(a, kind, { ...original, name: 'client@example.net' })).status).toBe(400)
        expect((await list(b, kind)).items).toEqual([])
      }
      expect((await save(a, kind, { ...original, answers: ['private'] })).status).toBe(400)
      expect((await save(a, kind, { ...original, apiKey: 'private' })).status).toBe(400)
      const first = await save(a, kind, original)
      expect(first.status).toBe(200)
      const template = (await first.json()).items[0]
      expect((await save(a, kind, original)).status).toBe(409)
      ctx.setActor(member)
      const copy = await list(b, kind)
      expect(copy.manage).toBe(false)
      expect(copy.items).toEqual([template])
      expect(Object.keys(template).sort()).toEqual(['content', 'name', 'revision'])
      expect((await save(b, kind, { ...template, content: null })).status).toBe(403)
      ctx.setActor(actor)
      const updates = await Promise.all(
        ['Plan A', 'Plan B'].map((content) =>
          save(a, kind, {
            ...template,
            content: changedContent(kind, original.content, content)
          })
        )
      )
      expect(updates.map((r) => r.status).sort()).toEqual([200, 409])
      const next = (await list(a, kind)).items[0]
      expect(next.revision).not.toBe(template.revision)
      if (kind === 'campaignLayout') {
        ctx.setActor(member)
        expect((await list(b, kind)).items[0].content).toMatch(/Plan [AB]/)
        expect(copy.items[0].content).toContain('Summer')
        ctx.setActor(actor)
      }
      expect((await save(a, kind, { ...template, content: null })).status).toBe(409)
      expect((await save(a, kind, { ...next, content: null })).status).toBe(200)
      expect((await list(b, kind)).items).toEqual([])
      expect(copy.items[0].content).toBe(original.content)
    }
    await db.deleteFrom('workspaceMember').where('userId', '=', 'bob').execute()
    ctx.setActor(member)
    expect((await ctx.app.request(path(b, 'board'))).status).toBe(404)
  } finally {
    await ctx.runtime.close()
  }
}, 30000)

test('a self-hosted studio provisions one hundred workspaces without checkout and each guest sees exactly their own catalogue', async () => {
  const ctx = await testApp()
  try {
    const owned: string[] = []
    const projects = []
    for (let i = 0; i < 4; i++) {
      const owner = 'studio' + i
      ctx.setActor({ userId: owner, name: owner, email: owner + '@example.org' })
      for (let j = 0; j < 25; j++) {
        const slug = owner + '-team-' + j
        const { workspace } = await ctx.api.workspaces.create({ body: { name: slug, slug } })
        owned.push(workspace.id)
      }
      const list = await ctx.api.workspaces.list()
      expect(await accountSeats(ctx.runtime.database, owner)).toBe(1)
      expect(list.workspaces.filter((w) => w.owner)).toHaveLength(25)
      expect(list.workspaces.every((w) => owned.slice(-25).includes(w.id))).toBe(true)
      const workspaceId = expectDefined(owned.at(-1))
      const { document } = await ctx.api.documents.create({
        params: { workspaceId },
        body: { name: 'Confidential' }
      })
      const path = '/api/v1/documents/' + document.id + '/templates/copy'
      const content = 'Only for ' + workspaceId
      const response = await ctx.app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Copy', revision: null, content })
      })
      expect(response.status).toBe(200)
      projects.push({ workspaceId, path, content })
    }
    expect(new Set(owned).size).toBe(100)
    // A designer in 25 teams costs one editing seat, regardless of the number of memberships.
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values(
        owned
          .slice(0, 25)
          .map((workspaceId) => ({ workspaceId, userId: 'designer', role: 'editor' as const }))
      )
      .execute()
    expect(await accountSeats(ctx.runtime.database, 'studio0')).toBe(2)
    expect(await accountSeats(ctx.runtime.database, 'studio1')).toBe(1)
    await ctx.runtime.database
      .updateTable('workspaceMember')
      .set({ role: 'viewer' })
      .where('userId', '=', 'designer')
      .execute()
    expect(await accountSeats(ctx.runtime.database, 'studio0')).toBe(1)
    for (let j = 0; j < 5; j++)
      await ctx.api.workspaces.create({ body: { name: 'Additional ' + j } })
    await expect(
      ctx.api.workspaces.create({ body: { name: 'Exceeds burst allowance' } })
    ).rejects.toMatchObject({ status: 429 })
    for (const { workspaceId, path, content } of projects) {
      const userId = 'viewer-' + workspaceId
      await ctx.runtime.database
        .insertInto('workspaceMember')
        .values({ userId, workspaceId, role: 'viewer' })
        .execute()
      ctx.setActor({ userId, name: 'Viewer', email: userId + '@example.org' })
      expect((await ctx.api.workspaces.list()).workspaces.map((w) => w.id)).toEqual([workspaceId])
      expect(
        (await (await ctx.app.request(path)).json()).items.map(
          (i: { content: string }) => i.content
        )
      ).toEqual([content])
      for (const other of projects)
        if (other.path !== path) expect((await ctx.app.request(other.path)).status).toBe(404)
    }
  } finally {
    await ctx.runtime.close()
  }
}, 45000)

test('an admin sees usage of a team inspector without design content and can stop a viewer installing or running any revision', async () => {
  const ctx = await testApp()
  try {
    const { workspaceId } = ctx,
      db = ctx.runtime.database
    const { document } = await ctx.api.documents.create({
      params: { workspaceId },
      body: { name: 'Unreleased earnings' }
    })
    const route = '/api/v1/documents/' + document.id + '/templates/inspector'
    const viewer = { userId: 'nora', name: 'Nora', email: 'nora@example.org' }
    await db
      .insertInto('workspaceMember')
      .values({ workspaceId, userId: viewer.userId, role: 'viewer' })
      .execute()
    const request = (suffix: string, data?: unknown) =>
      ctx.app.request(
        route + suffix,
        data
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(data)
            }
          : {}
      )
    const publish = async (revision: string | null) => {
      const res = await request('', {
        name: 'Secret launch',
        content: JSON.stringify({
          version: 1,
          permission: 'inspect.selection',
          fields: revision ? ['height'] : ['width']
        }),
        revision
      })
      expect(res.status).toBe(200)
      return (await res.json()).items[0].revision as string
    }
    for (const change of [
      { permission: 'network' },
      { permission: 'write' },
      { code: 'fetch()' },
      { fields: ['auth'] },
      { url: 'https://external.invalid' },
      { version: 2 }
    ]) {
      const content = JSON.stringify({
        version: 1,
        permission: 'inspect.selection',
        fields: ['width'],
        ...change
      })
      expect((await request('', { name: 'Side door', content, revision: null })).status).toBe(400)
    }
    const revision = await publish(null)
    const event = (action: string, version = revision) =>
      request('/events', { revision: version, action })
    ctx.setActor(viewer)
    expect((await request('/policy', { audience: 'all' })).status).toBe(403)
    expect(
      (await request('/events', { action: 'install', revision, text: 'Unreleased earnings' }))
        .status
    ).toBe(400)
    expect((await event('run')).status).toBe(403)
    expect((await event('install')).status).toBe(204)
    expect((await event('install')).status).toBe(204)
    ctx.setActor(actor)
    expect((await event('run')).status).toBe(403)
    ctx.setActor(viewer)
    for (const action of ['run', 'error', 'remove']) expect((await event(action)).status).toBe(204)
    expect((await event('run')).status).toBe(403)
    expect((await request('/events')).status).toBe(403)
    ctx.setActor(actor)
    const report = await request('/events')
    const data = await report.text()
    expect(data).not.toContain('Secret launch')
    expect(data).not.toContain('Unreleased')
    expect(data).not.toContain('width')
    expect(data).not.toContain('@example')
    expect(JSON.parse(data)).toMatchObject({
      items: [{ revision, install: 1, run: 1, error: 1, remove: 1 }]
    })
    ctx.setActor(viewer)
    expect((await event('install')).status).toBe(204)
    ctx.setActor(actor)
    const update = await publish(revision)
    ctx.setActor(viewer)
    expect((await event('run')).status).toBe(409)
    expect((await event('run', update)).status).toBe(403)
    expect((await event('install', update)).status).toBe(204)
    expect((await event('run', update)).status).toBe(204)
    ctx.setActor(actor)
    expect((await request('/policy', { audience: 'editors' })).status).toBe(204)
    ctx.setActor(viewer)
    expect((await request('')).status).toBe(403)
    expect((await ctx.app.request(route.replace('/inspector', '/widget'))).status).toBe(403)
    expect((await ctx.app.request(route.replace('/inspector', '/connector'))).status).toBe(403)
    expect((await event('install', update)).status).toBe(403)
    expect((await event('run', update)).status).toBe(403)
    ctx.setActor(actor)
    expect((await request('/policy', { audience: 'all' })).status).toBe(204)
    ctx.setActor(viewer)
    expect((await event('run', update)).status).toBe(403)
    ctx.setActor(actor)
    expect((await request('')).status).toBe(200)
    expect(
      (await request('', { name: 'Secret launch', content: null, revision: update })).status
    ).toBe(200)
    expect((await event('run', update)).status).toBe(409)
    expect(
      (
        await db
          .selectFrom('document')
          .select('name')
          .where('id', '=', document.id)
          .executeTakeFirst()
      )?.name
    ).toBe('Unreleased earnings')
  } finally {
    await ctx.runtime.close()
  }
})

function changedContent(kind: string, original: string, content: string) {
  if (kind === 'inspector')
    return original.replace('width', content === 'Plan A' ? 'height' : 'padding')
  return kind === 'campaignLayout' ? original.replace('Summer', content) : content
}

test('only an administrator publishes a connector. Never accept a credential or an outdated withdrawal', async () => {
  const ctx = await testApp()
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Shop' }
    })
    const path = '/api/v1/documents/' + document.id + '/templates/connector'
    const publish = (content: string | null, revision: string | null = null) =>
      ctx.app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Fulfilment', content, revision })
      })
    const spec = { name: 'Orders', url: 'https://jobs.example.org/mcp', access: 'Order history' }
    for (const invalid of [
      { ...spec, url: 'http://localhost/mcp' },
      { ...spec, url: spec.url + '?key=x' },
      { ...spec, token: 'private' },
      { ...spec, access: 'password=test' }
    ]) {
      expect((await publish(JSON.stringify(invalid))).status).toBe(400)
    }
    const res = await publish(JSON.stringify(spec))
    expect(res.status).toBe(200)
    const first = (await res.json()).items[0]
    const viewer = { userId: 'viewer', email: 'reader@example.org', name: 'Reader' }
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values({ workspaceId: ctx.workspaceId, userId: viewer.userId, role: 'viewer' })
      .execute()
    ctx.setActor(viewer)
    expect((await (await ctx.app.request(path)).json()).items).toEqual([first])
    expect((await publish(null, first.revision)).status).toBe(403)
    ctx.setActor(actor)
    const policy = (audience: string) =>
      ctx.app.request(path.replace('/connector', '/inspector/policy'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ audience })
      })
    expect((await policy('editors')).status).toBe(204)
    ctx.setActor(viewer)
    expect((await ctx.app.request(path)).status).toBe(403)
    expect((await publish(JSON.stringify(spec), first.revision)).status).toBe(403)
    ctx.setActor(actor)
    expect((await policy('all')).status).toBe(204)
    expect((await publish(null, first.revision)).status).toBe(409)
    ctx.setActor(viewer)
    const refreshed = (await (await ctx.app.request(path)).json()).items[0]
    expect(refreshed.revision).not.toBe(first.revision)
    ctx.setActor(actor)
    const replacement = await publish(
      JSON.stringify({ ...spec, access: 'Status only' }),
      refreshed.revision
    )
    const current = (await replacement.json()).items[0]
    expect(current.revision).not.toBe(first.revision)
    expect((await publish(null, first.revision)).status).toBe(409)
    expect((await publish(null, current.revision)).status).toBe(200)
    ctx.setActor(viewer)
    expect((await (await ctx.app.request(path)).json()).items).toEqual([])
  } finally {
    await ctx.runtime.close()
  }
})
