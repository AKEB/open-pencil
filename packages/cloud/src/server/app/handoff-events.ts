import type { CloudAPIEnvironment } from '#cloud/server/api'
import { userIdText, type CloudDatabase } from '#cloud/server/db'
import { recordGrant } from '#cloud/server/db/access-audit'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import { documentParams } from '#cloud/server/validation'
import { Hono } from 'hono'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

import { touch, recentTouches } from './layer-touches'

/** A bounded, document-scoped feed. No design payloads, email addresses or signed media URLs. */
const receiptSchema = v.strictObject({ event: v.picklist(['received', 'exported']) })
export function handoffEvents(db: Kysely<CloudDatabase>, audit = false) {
  const app = new Hono<CloudAPIEnvironment>()
  app.post('/:documentId/receipt', documentParams, async (c) => {
    if (!audit) return c.body(null, 204)
    const { documentId } = c.req.valid('param')
    const actor = c.get('actor').userId
    if (
      !v.is(v.pipe(v.string(), v.uuid()), documentId) ||
      !(await resolveDocumentAccess(db, actor, documentId))
    )
      return c.notFound()
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.body(null, 415)
    const input = v.safeParse(receiptSchema, await c.req.json().catch(() => null))
    if (!input.success) return c.body(null, 400)
    await recordGrant(db, actor, documentId, {
      subjectType: 'document',
      action:
        input.output.event === 'exported' ? 'document.export-reported' : 'document.receipt-reported'
    })
    return c.body(null, 204)
  })
  app.post('/:documentId/layer-touches', documentParams, async (c) => {
    const { documentId } = c.req.valid('param')
    if (!v.is(v.pipe(v.string(), v.uuid()), documentId)) return c.notFound()
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.body(null, 415)
    const status = await touch(
      db,
      documentId,
      c.get('actor').userId,
      await c.req.json().catch(() => null)
    )
    return c.body(null, status)
  })
  app.get('/:documentId/handoff-events', documentParams, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const doc = c.req.valid('param').documentId
    if (!v.is(v.pipe(v.string(), v.uuid()), doc)) return c.notFound()
    const userId = c.get('actor').userId
    const rights = await resolveDocumentAccess(db, userId, doc)
    if (!rights?.canManageSharing || rights.permission !== 'edit') return c.notFound()
    const layer = c.req.query('layer')
    if (layer !== undefined) {
      if (!layer || layer.length > 256 || c.req.query('after') !== undefined)
        return c.json({ error: 'Invalid layer' }, 400)
      const events = await db
        .selectFrom('handoffEvent as e')
        .innerJoin('document as d', 'd.id', 'e.documentId')
        .leftJoin('user', (j) => j.onRef(userIdText, '=', 'e.actor'))
        .where('e.documentId', '=', doc)
        .whereRef('e.workspaceId', '=', 'd.workspaceId')
        .where('d.disabledAt', 'is', null)
        .where('d.deletedAt', 'is', null)
        .where('e.layerId', '=', layer)
        .orderBy('e.sequence', 'desc')
        .limit(20)
        .select(['e.id', 'e.createdAt', 'e.revisionId', 'user.name as author'])
        .execute()
      // The saver of a shared revision can differ from the person who approved a layer.
      const latestSave = await db
        .selectFrom('document as d')
        .innerJoin('documentRevision as r', (j) =>
          j.onRef('r.id', '=', 'd.currentRevisionId').onRef('r.documentId', '=', 'd.id')
        )
        .leftJoin('user', (j) => j.onRef(userIdText, '=', 'r.createdBy'))
        .where('d.id', '=', doc)
        .where('d.disabledAt', 'is', null)
        .where('d.deletedAt', 'is', null)
        .select(['r.id as revisionId', 'r.createdAt', 'user.name as author'])
        .executeTakeFirst()
      const edits = await recentTouches(db, doc, events[0], latestSave)
      return c.json({ version: 1, layer, events, edits, latestSave: latestSave ?? null })
    }
    const offset = c.req.query('after') ?? '0',
      limit = c.req.query('limit') ?? '50'
    if (
      !/^\d{1,10}$/.test(offset) ||
      Number(offset) > 2147483647 ||
      !/^\d{1,3}$/.test(limit) ||
      Number(limit) < 1 ||
      Number(limit) > 100
    )
      return c.json({ error: 'Invalid window' }, 400)
    const rows = await db
      .selectFrom('handoffEvent as e')
      .innerJoin('document as d', 'd.id', 'e.documentId')
      .where('e.documentId', '=', doc)
      .whereRef('d.workspaceId', '=', 'e.workspaceId')
      .where('d.disabledAt', 'is', null)
      .where('d.deletedAt', 'is', null)
      .where('e.sequence', '>', Number(offset))
      .orderBy('e.sequence', 'asc')
      .limit(Number(limit) + 1)
      .select([
        'e.sequence',
        'e.documentId',
        'e.workspaceId',
        'e.id',
        'e.actor',
        'e.layerId',
        'e.createdAt',
        'e.revisionId'
      ])
      .execute()
    const items = rows
      .slice(0, Number(limit))
      .map((row) => ({ ...row, type: row.revisionId ? 'baseline.set' : 'baseline.cleared' }))
    return c.json({
      version: 1,
      items,
      next: items.at(-1)?.sequence ?? Number(offset),
      more: rows.length > items.length
    })
  })
  return app
}
