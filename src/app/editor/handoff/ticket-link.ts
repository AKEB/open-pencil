import * as v from 'valibot'

import { readBrief } from './brief'

// Fail closed on a slow issue response, including a stalled body.
const ticketTimeoutMs = 15000
const identitySchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({ project_id: v.number(), iid: v.number() })
)
export function updatedDraft(draft: string, previous: string | undefined, next: string) {
  if (previous === undefined) return draft ? draft + '\n\n' + next : next
  const start = draft.indexOf(previous)
  if (start === -1 || start !== draft.lastIndexOf(previous))
    throw new Error('Resolve local edits first')
  return draft.slice(0, start) + next + draft.slice(start + previous.length)
}
async function bodyOf(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Empty issue')
  const text = new TextDecoder('utf-8', { fatal: true })
  let content = '',
    size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return content + text.decode()
      size += chunk.value.byteLength
      if (size > 131072) throw new Error('Large issue')
      content += text.decode(chunk.value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
export function linkedTicket(
  address: string,
  token: string,
  send: (url: string, init: RequestInit) => Promise<Response> = fetch
) {
  const url = new URL(address)
  const jira = /^\/rest\/api\/[23]\/issue\/([A-Z][A-Z0-9_]{0,20}-[1-9]\d{0,9})$/.exec(url.pathname)
  const git = /^\/api\/v4\/projects\/([1-9]\d{0,12})\/issues\/([1-9]\d{0,12})$/.exec(url.pathname)
  if (
    url.protocol !== 'https:' ||
    url.href !== url.origin + url.pathname ||
    (!jira && !git) ||
    !token ||
    token.length > 4096
  )
    throw new Error('Expected issue API URL')
  if (jira) url.searchParams.set('fields', 'summary,description')
  const session = new AbortController()
  function close() {
    session.abort()
    token = ''
  }
  async function read() {
    session.signal.throwIfAborted()
    const signal = AbortSignal.any([session.signal, AbortSignal.timeout(ticketTimeoutMs)])
    const res = await send(url.href, {
      signal,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer'
    })
    if (!res.ok || res.redirected) {
      close()
      throw new Error('Unavailable')
    }
    const raw = await bodyOf(res)
    signal.throwIfAborted()
    const issue = readBrief('issue.json', raw)
    if (jira && issue.issue !== jira[1]) throw new Error('Different ticket')
    if (git) {
      const { project_id: project, iid } = v.parse(identitySchema, raw)
      if (issue.issue || project !== Number(git[1]) || iid !== Number(git[2]))
        throw new Error('Wrong issue')
    }
    return issue
  }
  async function verify(preview: Awaited<ReturnType<typeof read>>) {
    const current = await read()
    if (current.text !== preview.text || current.issue !== preview.issue)
      throw new Error('Issue changed')
  }
  return { read, verify, close }
}
