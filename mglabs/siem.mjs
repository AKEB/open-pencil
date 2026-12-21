import { randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'

export async function deliver(cursor, load, send, commit) {
  const page = await load(cursor)
  if (
    !Array.isArray(page?.items) ||
    page.items.length > 100 ||
    typeof page.more !== 'boolean' ||
    (page.more && !page.items.length)
  )
    throw new Error('Invalid audit page')
  const events = page.items.map(
    ({ id, action, actorUserId, subjectId, subjectType, createdAt, deliveryOrder, active }, i) => {
      if (
        deliveryOrder !== cursor + i + 1 ||
        typeof id !== 'string' ||
        !id ||
        typeof action !== 'string'
      )
        throw new Error('Missing audit record')
      return {
        id,
        action,
        actorUserId,
        subjectId,
        subjectType,
        createdAt,
        deliveryOrder,
        ...(typeof active === 'boolean' ? { active } : {})
      }
    }
  )
  if (String(cursor + events.length) !== page.next) throw new Error('Invalid next cursor')
  for (const event of events) {
    await send(event, event.id)
    await commit(event.deliveryOrder)
  }
  return { next: cursor + events.length, more: page.more }
}

if (import.meta.main) {
  const [source, target, position, reader, writer] = process.argv.slice(2)
  const feed = new URL('/api/v1/audit', source)
  const sink = new URL(target)
  if (
    !position ||
    !reader ||
    !writer ||
    reader === writer ||
    [feed, sink].some((u) => u.protocol !== 'https:' || u.username || u.password)
  )
    throw new Error('Expected HTTPS endpoints, cursor path and two credential files')
  async function request(url, file, options = {}) {
    const key = (await readFile(file, 'utf8')).trim()
    if (!key) throw new Error('Missing credential')
    const deliveryTimeoutMs = 15000
    const response = await fetch(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(deliveryTimeoutMs),
      headers: { ...options.headers, authorization: 'Bearer ' + key }
    })
    if (!response.ok) throw new Error('Delivery HTTP ' + response.status)
    return response
  }
  const value = await readFile(position, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '0'
    throw error
  })
  if (!/^\d{1,10}$/.test(value)) throw new Error('Invalid checkpoint')
  let cursor = Number(value)
  for (;;) {
    const page = await deliver(
      cursor,
      async (after) => {
        feed.searchParams.set('after', String(after))
        return (await request(feed, reader)).json()
      },
      async (event, key) => {
        const ack = await request(sink, writer, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body: JSON.stringify(event)
        })
        await ack.body?.cancel()
      },
      async (n) => {
        const tmp = position + '.' + randomUUID()
        await writeFile(tmp, String(n), { flag: 'wx', mode: 0o600, flush: true })
        await rename(tmp, position)
      }
    )
    cursor = page.next
    if (!page.more) break
  }
  process.stdout.write('Delivered through ' + cursor + '\n')
}
