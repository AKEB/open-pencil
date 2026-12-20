import { test, expect } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'

import { actor, testApp, checksum } from './publication-context'

test('an operator reconciles document access and a download grant without recording file names, signed URLs or rejected actions as successes', async () => {
  for (const enabled of [false, true]) {
    const ctx = await testApp(actor, true, false, enabled)
    try {
      const { database } = ctx.runtime
      const docs = ctx.api.documents
      const { document } = await docs.create({
        params: { workspaceId: ctx.workspaceId },
        body: { name: 'Private campaign' }
      })
      const params = { documentId: document.id }
      await docs.access({ params })
      expect(await outcome(docs.download({ params }))).toMatchObject({ status: 404 })
      const upload = await docs.createUpload({
        params,
        body: {
          baseRevisionId: null,
          byteSize: 128,
          checksum,
          contentType: 'application/octet-stream'
        }
      })
      const row = await database
        .selectFrom('upload')
        .select('objectKey')
        .where('id', '=', upload.id)
        .executeTakeFirstOrThrow()
      ctx.objects.put(row.objectKey, {
        byteSize: 128,
        checksum,
        checksumVerification: 'native',
        contentType: 'application/octet-stream'
      })
      await docs.commitUpload({
        params: { uploadId: upload.id },
        body: { checksum, name: 'Private campaign' }
      })
      await docs.download({ params })
      const notify = (body: object) =>
        ctx.app.request('/api/v1/documents/' + document.id + '/receipt', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        })
      expect((await notify({ event: 'received' })).status).toBe(204)
      expect((await notify({ event: 'exported' })).status).toBe(204)
      expect((await notify({ event: 'exported', filename: 'Private campaign' })).status).toBe(
        enabled ? 400 : 204
      )
      ctx.setActor({ userId: 'stranger', name: 'Guest', email: 'guest@example.org' })
      expect(await outcome(docs.access({ params }))).toMatchObject({ status: 404 })
      expect(await outcome(docs.download({ params }))).toMatchObject({ status: 404 })
      expect((await notify({ event: 'exported' })).status).toBe(enabled ? 404 : 204)
      const events = await database
        .selectFrom('adminAuditEvent')
        .selectAll()
        .where('subjectId', '=', document.id)
        .execute()
      expect(events.map((r) => r.action).sort()).toEqual(
        enabled
          ? [
              'document.access-granted',
              'document.download-issued',
              'document.export-reported',
              'document.receipt-reported'
            ]
          : []
      )
      for (const event of events) {
        expect(event.actorUserId).toBe(actor.userId)
        expect(event.metadata).toEqual({})
      }
      expect(JSON.stringify(events)).not.toContain('Private campaign')
      expect(JSON.stringify(events)).not.toContain(row.objectKey)
    } finally {
      await ctx.runtime.close()
    }
  }
})
