import { test, expect } from 'bun:test'

import { createCloudTestDatabase } from '#cloud-tests/helpers/database'
import { auditFeed } from '#cloud/runtime/node/audit-feed'
import { listen } from '#cloud/runtime/node/listen'
import * as v from 'valibot'

test('SIEM resumes a page after an outage, includes late records and rejects the retired key', async () => {
  const { database, close } = await createCloudTestDatabase()
  const old = crypto.randomUUID()
  let key: string = old
  const service = () =>
    listen(
      auditFeed(database, async () => key),
      0,
      '127.0.0.1'
    )
  let http = await service()
  try {
    const actorUserId = crypto.randomUUID()
    const put = async (action: string, createdAt = new Date('2026-01-03')) => {
      const id = crypto.randomUUID()
      await database
        .insertInto('adminAuditEvent')
        .values({
          id,
          action,
          actorUserId,
          subjectId: actorUserId,
          subjectType: 'user',
          metadata: { active: false, email: 'private@example.org', credential: key },
          createdAt
        })
        .execute()
      return id
    }
    const expected = await Promise.all(
      ['directory.joined', 'directory.synchronized', 'workspace.transferred'].map((action) =>
        put(action)
      )
    )
    const get = (cursor: string, token = key) =>
      fetch('http://127.0.0.1:' + http.url.port + '/api/v1/audit?limit=2&after=' + cursor, {
        headers: { authorization: 'Bearer ' + token }
      })
    const read = async (cursor: string) => {
      const res = await get(cursor)
      expect(res.status).toBe(200)
      const text = await res.text()
      expect(text).not.toContain('private@')
      expect(text).not.toContain('metadata')
      if (text.includes('directory.synchronized')) expect(text).toContain('"active":false')
      else expect(text).not.toContain('"active":')
      expect(text).not.toContain(old)
      expect(text).not.toContain(key)
      return v.parse(
        v.pipe(
          v.string(),
          v.parseJson(),
          v.object({
            items: v.array(v.object({ id: v.string() })),
            next: v.string(),
            more: v.boolean()
          })
        ),
        text
      )
    }
    const page = await read('0')
    expect(page.items).toHaveLength(2)
    expect(page.more).toBe(true)
    await http.close()
    key = crypto.randomUUID()
    http = await service()
    expect((await get(page.next, old)).status).toBe(401)
    expected.push(await put('directory.synchronized', new Date('2025-01-01')))
    const [next, replayed] = await Promise.all([read(page.next), read(page.next)])
    expect(next).toEqual(replayed)
    expect(next.more).toBe(false)
    expect([...page.items, ...next.items].map((r) => r.id).sort()).toEqual(expected.sort())
    expect(await read(next.next)).toMatchObject({ next: next.next, items: [] })
    expect((await get('-1')).status).toBe(400)
    key = ''
    expect((await get('0')).status).toBe(503)
  } finally {
    await http.close()
    await close()
  }
})
