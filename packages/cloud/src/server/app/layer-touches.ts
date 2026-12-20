import { userIdText, type CloudDatabase } from '#cloud/server/db'
import { resolveDocumentAccess } from '#cloud/server/documents/access'
import type { Kysely } from 'kysely'
import * as v from 'valibot'

// These are edit reports, not audit records. The session supplies the account.
// No text, properties or client-supplied names/times are accepted.
const inputSchema = v.strictObject({
  room: v.pipe(v.string(), v.maxLength(128)),
  layers: v.pipe(
    v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(128), v.regex(/^[a-zA-Z0-9_:-]+$/))),
    v.minLength(1),
    v.maxLength(100)
  )
})
export async function touch(db: Kysely<CloudDatabase>, doc: string, actor: string, body: unknown) {
  const { success, output } = v.safeParse(inputSchema, body)
  if (!success) return 400
  return db.transaction().execute(async (tx) => {
    const row = await tx
      .selectFrom('document')
      .where('id', '=', doc)
      .select('collaborationEpoch')
      .forUpdate()
      .executeTakeFirst()
    if (!row || (await resolveDocumentAccess(tx, actor, doc))?.permission !== 'edit') return 404
    const epoch = row.collaborationEpoch
    if (output.room !== 'cloud:' + doc + ':' + epoch) return 409
    // Store only after the first handoff and bound the number of rows per document.
    const active = await tx
      .selectFrom('documentBaseline')
      .select('token')
      .where('documentId', '=', doc)
      .where('versionId', 'is not', null)
      .executeTakeFirst()
    if (!active) return 204
    await tx
      .insertInto('layerTouch')
      .values(
        [...new Set(output.layers)].map((layerId) => ({ documentId: doc, epoch, actor, layerId }))
      )
      .onConflict((c) =>
        c
          .columns(['documentId', 'layerId'])
          .doUpdateSet((eb) => ({ epoch, actor, createdAt: eb.ref('excluded.createdAt') }))
      )
      .execute()
    const old = tx
      .selectFrom('layerTouch')
      .select('layerId')
      .where('documentId', '=', doc)
      .orderBy('createdAt', 'desc')
      .orderBy('layerId')
      .offset(2000)
    await tx
      .deleteFrom('layerTouch')
      .where('documentId', '=', doc)
      .where('layerId', 'in', old)
      .execute()
    return 204
  })
}
export async function recentTouches(
  db: Kysely<CloudDatabase>,
  doc: string,
  event: { revisionId: string | null; createdAt: Date } | undefined,
  save: { createdAt: Date } | undefined
) {
  if (!event?.revisionId || !save) return []
  return db
    .selectFrom('layerTouch as t')
    .innerJoin('document as d', (j) =>
      j.onRef('d.id', '=', 't.documentId').onRef('d.collaborationEpoch', '=', 't.epoch')
    )
    .innerJoin('user', (j) => j.onRef(userIdText, '=', 't.actor'))
    .where('t.documentId', '=', doc)
    .where('t.createdAt', '>', event.createdAt)
    .where('t.createdAt', '<=', save.createdAt)
    .orderBy('t.createdAt', 'desc')
    .limit(2000)
    .select(['t.layerId', 't.createdAt', 'user.name as author'])
    .execute()
}
