import { randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { archiveEvent, deliver } from './audit-inbox.mjs'
export { deliver }

export function verifyReceipt(response, id, required) {
  const receipt = response.headers.get('Idempotency-Key')
  if ((required || receipt !== null) && receipt !== id) throw new Error('Unconfirmed SIEM event')
}
if (import.meta.main) {
  const [source, target, position, reader, writer] = process.argv.slice(2)
  const feed = new URL('/api/v1/audit', source)
  const local = target?.startsWith('file:')
  const sink = new URL(target)
  if (
    !position ||
    !reader ||
    (!local && !writer) ||
    (local && (writer || sink.host || sink.search || sink.hash)) ||
    reader === writer ||
    (local ? [feed] : [feed, sink]).some((u) => u.protocol !== 'https:' || u.username || u.password)
  )
    throw new Error(
      'Expected HTTPS feed, HTTPS sink or private file directory, cursor and matching credentials'
    )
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
        if (local) return archiveEvent(fileURLToPath(sink), event)
        const ack = await request(sink, writer, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body: JSON.stringify(event)
        })
        await ack.body?.cancel()
        verifyReceipt(ack, key, process.env.MGLABS_SIEM_VERIFY === 'required')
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
