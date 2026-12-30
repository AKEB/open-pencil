import { expect, test } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'
import { COVER_PNG, saveDocument } from '#cloud-tests/helpers/save'

import { testApp, FILE_BYTES } from './revision-context'

test('concurrent identical saves acknowledge a single revision without hiding divergent edits', async () => {
  const c = await testApp()
  try {
    const baseRevisionId = await saveDocument(
      { api: c.api, database: c.runtime.database, objects: c.objects.store },
      c.documentId,
      null,
      'initial',
      COVER_PNG
    )
    const { coverChecksum } = await c.runtime.database
      .selectFrom('documentRevision')
      .select('coverChecksum')
      .where('id', '=', baseRevisionId)
      .executeTakeFirstOrThrow()
    if (!coverChecksum) throw new Error('Missing cover')
    const checksum = 'B'.repeat(43) + '='
    const file = {
      byteSize: FILE_BYTES,
      checksum,
      contentType: 'application/octet-stream' as const
    }
    const offer = async (hash = checksum, base = baseRevisionId) => {
      const { id } = await c.api.documents.createUpload({
        params: { documentId: c.documentId },
        body: { ...file, baseRevisionId: base, checksum: hash }
      })
      const row = await c.runtime.database
        .selectFrom('upload')
        .select('objectKey')
        .where('id', '=', id)
        .executeTakeFirstOrThrow()
      c.objects.put(row.objectKey, { ...file, checksum: hash, checksumVerification: 'native' })
      return id
    }
    const commit = (uploadId: string, changes = {}) =>
      c.api.documents.commitUpload({
        params: { uploadId },
        body: {
          checksum,
          name: 'Poster',
          kind: 'design',
          cover: coverChecksum,
          statuses: [],
          images: [{ name: 'b'.repeat(40), checksum: coverChecksum }],
          ...changes
        }
      })
    const other = 'C'.repeat(43) + '='
    const different = await offer(other)
    const a = await offer()
    const b = await offer()
    const [first, second] = await Promise.all([commit(a), commit(b)])
    expect(first.document.currentRevisionId).not.toBe(baseRevisionId)
    expect(second.document.currentRevisionId).toBe(first.document.currentRevisionId)
    expect((await commit(b)).document.currentRevisionId).toBe(first.document.currentRevisionId)
    expect((await commit(await offer())).document.currentRevisionId).toBe(
      first.document.currentRevisionId
    )
    const conflict = { status: 409, code: 'revision_conflict' }
    expect(await outcome(commit(different, { checksum: other }))).toMatchObject(conflict)
    expect(await outcome(offer(other))).toMatchObject(conflict)
    for (const change of [
      { name: 'New title' },
      { cover: undefined },
      { images: [] },
      { kind: 'board' },
      { images: [{ name: 'a'.repeat(40), checksum: other }] },
      { statuses: [{ id: '1', name: 'Layer', status: { id: 'ready', name: 'Ready' } }] }
    ]) {
      expect(await outcome(commit(await offer(), change))).toMatchObject(conflict)
    }
    const head = first.document.currentRevisionId
    if (!head) throw new Error('Missing revision')
    await c.runtime.database
      .updateTable('document')
      .set({ collaborationFormat: 12 })
      .where('id', '=', c.documentId)
      .execute()
    const reopened = await commit(await offer(checksum, head))
    expect(reopened.document.currentRevisionId).toBe(head)
    expect(reopened.document.version).toBe(first.document.version)
    const rows = await c.runtime.database
      .selectFrom('documentRevision')
      .select('id')
      .where('documentId', '=', c.documentId)
      .execute()
    expect(rows).toHaveLength(2)
    const reservations = await c.runtime.database
      .selectFrom('uploadStorageReservation')
      .select(['committedAt', 'releasedAt'])
      .where('uploadId', 'in', [a, b])
      .execute()
    expect(reservations.filter((r) => r.committedAt && !r.releasedAt)).toHaveLength(1)
    expect(reservations.filter((r) => r.releasedAt && !r.committedAt)).toHaveLength(1)
    const next = await commit(await offer(other, head), { checksum: other })
    expect(next.document.currentRevisionId).not.toBe(head)
    expect(await outcome(offer(other))).toMatchObject(conflict)
  } finally {
    await c.runtime.close()
  }
})
