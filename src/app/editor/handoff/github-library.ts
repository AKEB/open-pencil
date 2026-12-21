import * as v from 'valibot'

const GITHUB_TIMEOUT_MS = 15000
const namePattern = /^[.]{0,1}[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/
const nameSchema = v.pipe(v.string(), v.regex(namePattern))
const repositorySchema = v.object({
  name: nameSchema,
  owner: v.object({ login: nameSchema, type: v.string() }),
  private: v.optional(v.boolean()),
  permissions: v.optional(v.object({ pull: v.boolean() }))
})
const listSchema = v.pipe(v.array(repositorySchema), v.maxLength(100))
const invalid = () => new Error('GitHub repository or revision unavailable')
export function personalLibraries(
  send: (url: string, init: RequestInit) => Promise<Response> = fetch
) {
  const accounts = new Map<string, { token: string; controller: AbortController }>()
  function disconnect(name: string) {
    const key = name.toLowerCase()
    accounts.get(key)?.controller.abort()
    accounts.delete(key)
  }
  function clear() {
    for (const name of accounts.keys()) disconnect(name)
  }
  async function request(key: string, path: string, raw = false) {
    const grant = accounts.get(key)
    if (!grant) throw invalid()
    const signal = AbortSignal.any([
      grant.controller.signal,
      AbortSignal.timeout(GITHUB_TIMEOUT_MS)
    ])
    const res = await send('https://api.github.com' + path, {
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal,
      headers: {
        ...(grant.token ? { Authorization: 'Bearer ' + grant.token } : {}),
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json'
      }
    })
    if (accounts.get(key) !== grant) throw invalid()
    if (
      res.status === 401 ||
      (res.status === 403 &&
        res.headers.get('x-ratelimit-remaining') !== '0' &&
        !res.headers.has('retry-after'))
    )
      disconnect(key)
    const max = raw ? 200000 : 3000000
    if (!res.ok || !res.body || Number(res.headers.get('content-length')) > max) throw invalid()
    const reader = res.body.getReader()
    const decode = new TextDecoder('utf-8', { fatal: true })
    let data = '',
      bytes = 0
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.length
      if (bytes > max) {
        await reader.cancel()
        throw invalid()
      }
      data += decode.decode(next.value, { stream: true })
    }
    if (accounts.get(key) !== grant || signal.aborted) throw invalid()
    return data + decode.decode()
  }
  async function list(name: string, page = 1) {
    const key = name.toLowerCase()
    if (!Number.isSafeInteger(page) || page < 1) throw invalid()
    const grant = accounts.get(key)
    if (!grant) throw invalid()
    const endpoint = grant.token ? '/user/repos?' : '/orgs/' + key + '/repos?type=public&'
    const text = await request(key, endpoint + 'per_page=100&sort=full_name&page=' + page)
    if (accounts.get(key) !== grant) throw invalid()
    const records = v.parse(listSchema, JSON.parse(text))
    const names = records
      .filter(
        (r) =>
          r.owner.type === 'Organization' &&
          r.owner.login.toLowerCase() === key &&
          (grant.token ? r.permissions?.pull : r.private === false)
      )
      .map((r) => r.name)
    return { names: [...new Set(names)], more: records.length === 100 }
  }
  function attach(name: string, token: string | null) {
    const key = name.toLowerCase()
    if (
      !/^[a-z0-9][a-z0-9-]{0,38}$/.test(key) ||
      (token !== null && !/^github_pat_[a-zA-Z0-9_]{20,240}$/.test(token)) ||
      accounts.has(key) ||
      accounts.size >= 8
    )
      throw invalid()
    accounts.set(key, { token: token ?? '', controller: new AbortController() })
    return key
  }
  async function read(name: string, repo: string, page: number, commit: string, path: string) {
    const key = name.toLowerCase()
    if (
      !/^[a-f0-9]{40}$/i.test(commit) ||
      !namePattern.test(repo) ||
      path.length > 255 ||
      !/^(?:[a-zA-Z0-9_-][\w.-]*\/)*[a-zA-Z0-9_-][\w.-]*\.json$/.test(path)
    )
      throw invalid()
    const grant = accounts.get(key)
    const current = await list(key, page)
    if (!grant || accounts.get(key) !== grant || !current.names.includes(repo)) throw invalid()
    const data = await request(
      key,
      '/repos/' + key + '/' + repo + '/contents/' + path + '?ref=' + commit,
      true
    )
    // Membership can be revoked after the content request has already returned 200.
    const after = await list(key, page)
    if (accounts.get(key) !== grant || !after.names.includes(repo)) throw invalid()
    return data
  }
  return {
    connect: (name: string, token: string) => attach(name, token),
    connectPublic: (name: string) => attach(name, null),
    disconnect,
    list,
    read,
    clear,
    names: () => Array.from(accounts.keys())
  }
}
