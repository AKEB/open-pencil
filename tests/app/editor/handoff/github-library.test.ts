import { test, expect } from 'bun:test'

import { personalLibraries } from '@/app/editor/handoff/github-library'

test('two studios have different repositories, revoking one blocks a pending preview and leaves the other working', async () => {
  const requested: string[] = []
  const first = 'github_pat_' + 'a'.repeat(38),
    second = 'github_pat_' + 'b'.repeat(38)
  const commit = 'a'.repeat(40)
  let revoke = false
  const send = async (input: string, options: RequestInit) => {
    const target = new URL(String(input))
    expect(target.origin).toBe('https://api.github.com')
    expect(options.redirect).toBe('error')
    const key = new Headers(options.headers).get('authorization')
    if (key === 'Bearer ' + first && revoke) return new Response(null, { status: 401 })
    if (target.pathname === '/user/repos')
      return Response.json(
        ['blue', 'red'].map((login) => ({
          name: login + '-ui',
          owner: { login, type: 'Organization' },
          permissions: { pull: true }
        }))
      )
    requested.push(target.pathname)
    if (target.pathname.includes('/red/')) expect(key).toBe('Bearer ' + second)
    else expect(key).toBe('Bearer ' + first)
    return Response.json({ version: 1, components: [] })
  }
  const library = personalLibraries(send)
  library.connect('Blue', first)
  library.connect('Red', second)
  expect((await library.list('Blue')).names).toEqual(['blue-ui'])
  expect((await library.list('Red')).names).toEqual(['red-ui'])
  const get = (org: string, repo: string) => library.read(org, repo, 1, commit, 'ui/mglabs.json')
  await expect(get('red', 'blue-ui')).rejects.toThrow()
  expect(requested).toHaveLength(0)
  await get('blue', 'blue-ui')
  revoke = true
  await expect(get('blue', 'blue-ui')).rejects.toThrow()
  expect(library.names()).toEqual(['red'])
  await get('red', 'red-ui')
  const pending = get('red', 'red-ui')
  library.disconnect('red')
  await expect(pending).rejects.toThrow()
  expect(requested).toEqual([
    '/repos/blue/blue-ui/contents/ui/mglabs.json',
    '/repos/red/red-ui/contents/ui/mglabs.json'
  ])
  expect(JSON.stringify(library)).not.toContain(second)
})

test('rate limiting keeps a connection, organization denial clears only the affected grant', async () => {
  let throttled = true
  const client = personalLibraries(
    async () =>
      new Response(null, { status: 403, headers: throttled ? { 'retry-after': '20' } : {} })
  )
  client.connect('first', 'github_pat_' + 'x'.repeat(24))
  client.connect('second', 'github_pat_' + 'y'.repeat(24))
  await expect(client.list('first')).rejects.toThrow()
  expect(client.names()).toEqual(['first', 'second'])
  throttled = false
  await expect(client.list('first')).rejects.toThrow()
  expect(client.names()).toEqual(['second'])
})
test('a public studio with .github can list its kit without credentials or unrelated projects', async () => {
  const client = personalLibraries(async (url, init) => {
    expect(new Headers(init.headers).has('authorization')).toBe(false)
    expect(url).toContain('/orgs/blue/repos?type=public')
    return Response.json(
      ['.github', 'kit', 'secret', 'other'].map((name) => ({
        name,
        private: name === 'secret',
        owner: { type: 'Organization', login: name === 'other' ? 'red' : 'blue' }
      }))
    )
  })
  const key = client.connectPublic('Blue')
  expect((await client.list(key)).names).toEqual(['.github', 'kit'])
  await expect(client.read(key, '..', 1, 'a'.repeat(40), 'kit.json')).rejects.toThrow()
})

test('a proxy streaming an oversized GitLab library cannot replace a reviewed mapping', async () => {
  const { gitlabLibrary } = await import('@/app/editor/handoff/mapping')
  let cancelled = false
  let requests = 0
  await expect(
    gitlabLibrary(
      'https://gitlab.example.org/company/design',
      'main',
      '',
      '',
      'library.json',
      async () => {
        requests++
        return new Response(
          new ReadableStream({
            pull(c) {
              c.enqueue(new Uint8Array(65536))
            },
            cancel() {
              cancelled = true
            }
          })
        )
      }
    )
  ).rejects.toThrow(/too large/)
  expect(cancelled).toBe(true)
  expect(requests).toBe(1)
})

test('a repository disappears during a successful download, the unapproved bytes cannot be previewed and a second organization still serves the same repo name', async () => {
  const active = new Set(['design', 'mobile'])
  const client = personalLibraries(async (url, init) => {
    const org = new Headers(init.headers).get('authorization')?.endsWith('d') ? 'design' : 'mobile'
    const target = new URL(url)
    if (target.pathname === '/user/repos')
      return Response.json(
        active.has(org)
          ? [
              {
                name: 'ui',
                owner: { login: org, type: 'Organization' },
                permissions: { pull: true }
              }
            ]
          : []
      )
    expect(target.pathname).toBe('/repos/' + org + '/ui/contents/kit.json')
    if (org === 'design') active.delete(org)
    return Response.json({ source: org })
  })
  for (const [org, c] of [
    ['design', 'd'],
    ['mobile', 'm']
  ])
    client.connect(org, 'github_pat_' + c.repeat(32))
  const preview = (org: string) => client.read(org, 'ui', 1, 'a'.repeat(40), 'kit.json')
  await expect(preview('design')).rejects.toThrow()
  expect(JSON.parse(await preview('mobile'))).toEqual({ source: 'mobile' })
})

test('180 | a private GitLab release survives a changed manifest, a moved branch and a revoked token without replacing the previous link', async () => {
  const { gitlabLibrary } = await import('@/app/editor/handoff/mapping')
  const { createHash } = await import('node:crypto')
  const { encode } = await import('js-base64')
  const body = JSON.stringify({ components: [{ layer: 'Pay' }] })
  const pin = 'a'.repeat(40)
  let version = pin,
    active = true,
    content = body
  const get = () =>
    gitlabLibrary(
      'https://gitlab.test/team/design',
      'main',
      'temporary',
      pin,
      'dev/kit.json',
      async (url, init) => {
        expect(new URL(url).pathname).toBe(
          '/api/v4/projects/team%2Fdesign/repository/files/dev%2Fkit.json'
        )
        expect(new Headers(init.headers).get('private-token')).toBe('temporary')
        if (!active) return new Response('', { status: 403 })
        return Response.json({
          encoding: 'base64',
          content: encode(content),
          content_sha256: createHash('sha256').update(body).digest('hex'),
          commit_id: version
        })
      }
    )
  const link = await get()
  content = '{}'
  await expect(get()).rejects.toThrow()
  content = body
  version = 'b'.repeat(40)
  await expect(get()).rejects.toThrow()
  version = pin
  active = false
  await expect(get()).rejects.toThrow()
  expect(link).toEqual({ revision: pin, json: body })
})
