import { randomUUID } from 'node:crypto'
import { open, link, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
export async function deliver(cursor, load, send, commit) {
  const page = await load(cursor)
  if (
    !Array.isArray(page?.items) ||
    page.items.length > 100 ||
    typeof page.more !== 'boolean' ||
    (page.more && !page.items.length)
  )
    throw new Error('Invalid audit page')
  const seen = new Set()
  const events = page.items.map(
    ({ id, action, actorUserId, subjectId, subjectType, createdAt, deliveryOrder, active }, i) => {
      if (
        deliveryOrder !== cursor + i + 1 ||
        typeof id !== 'string' ||
        !id ||
        seen.has(id) ||
        typeof action !== 'string'
      )
        throw new Error('Missing audit record')
      seen.add(id)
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

// Publish only complete records. A hard link cannot replace an earlier receipt.
export async function archiveEvent(directory, input) {
  const { id, deliveryOrder } = input
  if (
    typeof id !== 'string' ||
    !/^[a-z0-9_-]{1,128}$/i.test(id) ||
    !Number.isSafeInteger(deliveryOrder) ||
    deliveryOrder < 1
  )
    throw new Error('Invalid receipt')
  let result
  await deliver(
    deliveryOrder - 1,
    () => ({ items: [input], next: String(deliveryOrder), more: false }),
    async (event) => {
      const bytes = JSON.stringify(event) + '\n',
        dest = join(directory, id + '.json'),
        file = join(directory, '.' + randomUUID())
      const handle = await open(file, 'wx', 0o600)
      try {
        try {
          await handle.writeFile(bytes)
          await handle.sync()
        } finally {
          await handle.close()
        }
        try {
          await link(file, dest)
          result = 'stored'
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
          if ((await readFile(dest, 'utf8')) !== bytes) throw new Error('Conflicting receipt')
          result = 'duplicate'
        }
      } finally {
        await unlink(file)
      }
      const folder = await open(directory, 'r')
      try {
        await folder.sync()
      } finally {
        await folder.close()
      }
    },
    () => undefined
  )
  return result
}
