import type { CloudDatabase } from '#cloud/server/db'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'

import { checkOperatorKey } from './operator-key'

// Assign delivery order only to committed rows. A transaction with an earlier
// creation timestamp can commit after a consumer has acknowledged a later event.
async function page(db: Kysely<CloudDatabase>, after: number, limit: number) {
  return db.transaction().execute(async (tx) => {
    await tx
      .insertInto('auditDelivery')
      .values({ id: 1, lastOrder: 0 })
      .onConflict((c) => c.column('id').doNothing())
      .execute()
    const { lastOrder } = await tx
      .selectFrom('auditDelivery')
      .select('lastOrder')
      .where('id', '=', 1)
      .forUpdate()
      .executeTakeFirstOrThrow()
    if (after > lastOrder) return null
    const outstanding = Math.max(0, limit + 1 - (lastOrder - after))
    if (outstanding) {
      const fresh = await tx
        .selectFrom('adminAuditEvent')
        .select('id')
        .where('deliveryOrder', 'is', null)
        .orderBy('createdAt')
        .orderBy('id')
        .limit(outstanding)
        .execute()
      let cursor = lastOrder
      for (const event of fresh)
        await tx
          .updateTable('adminAuditEvent')
          .set({ deliveryOrder: ++cursor })
          .where('id', '=', event.id)
          .execute()
      if (cursor !== lastOrder)
        await tx
          .updateTable('auditDelivery')
          .set({ lastOrder: cursor })
          .where('id', '=', 1)
          .execute()
    }
    const rows = await tx
      .selectFrom('adminAuditEvent')
      .select([
        'id',
        'action',
        'actorUserId',
        'subjectId',
        'subjectType',
        'createdAt',
        'deliveryOrder',
        'metadata'
      ])
      .where('deliveryOrder', '>', after)
      .orderBy('deliveryOrder')
      .limit(limit + 1)
      .execute()
    const items = rows.slice(0, limit).map(({ metadata, ...event }) => {
      // A directory change can be a role edit or an actual suspension. Expose
      // only the boolean required by the receiver, never arbitrary metadata.
      if (
        event.action === 'directory.synchronized' &&
        metadata &&
        typeof metadata === 'object' &&
        'active' in metadata &&
        typeof metadata.active === 'boolean'
      )
        return { ...event, active: metadata.active }
      return event
    })
    return { items, next: String(items.at(-1)?.deliveryOrder ?? after), more: rows.length > limit }
  })
}
export function auditFeed(db: Kysely<CloudDatabase>, readSecret: () => Promise<string>) {
  const app = new Hono()
  app.onError(() => new Response(null, { status: 503 }))
  app.get('/api/v1/audit', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const status = await checkOperatorKey(readSecret, c.req.header('authorization'))
    if (status !== 200) return c.body(null, status)
    const after = c.req.query('after') ?? '0',
      limit = c.req.query('limit') ?? '50'
    if (
      !/^\d{1,10}$/.test(after) ||
      !/^\d{1,3}$/.test(limit) ||
      Number(limit) < 1 ||
      Number(limit) > 100
    )
      return c.body(null, 400)
    const result = await page(db, Number(after), Number(limit))
    if (!result) return c.body(null, 400)
    return c.json(result)
  })
  return async (req: Request) => app.fetch(req)
}
