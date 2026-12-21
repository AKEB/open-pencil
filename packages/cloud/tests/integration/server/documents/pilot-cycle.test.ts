import { expect, test } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'

import { actor, testApp } from './publication-context'

test('166 | restore the approved checkout without granting former developers or the old review link access again', async () => {
  const ctx = await testApp(actor, true)
  const dev = { userId: 'dev', email: 'dev@example.org', name: 'Developer' }
  try {
    const { api, workspaceId } = ctx
    const { document } = await api.documents.create({
      params: { workspaceId },
      body: { name: 'Checkout' }
    })
    const params = { documentId: document.id }
    const preview = () => api.documents.download({ params })
    const save = async (checksum: string, baseRevisionId: string | null) => {
      const file = { byteSize: 128, contentType: 'application/octet-stream', checksum } as const
      const upload = await api.documents.createUpload({ params, body: { baseRevisionId, ...file } })
      const row = await ctx.runtime.database
        .selectFrom('upload')
        .select('objectKey')
        .where('id', '=', upload.id)
        .executeTakeFirstOrThrow()
      ctx.objects.put(row.objectKey, { ...file, checksumVerification: 'native' })
      const committed = await api.documents.commitUpload({
        params: { uploadId: upload.id },
        body: { checksum }
      })
      const current = committed.document.currentRevisionId
      if (!current) throw new Error('No saved version')
      return current
    }
    const approved = 'A'.repeat(43) + '='
    const revisionId = await save(approved, null)
    const { version } = await api.versions.save({
      params,
      body: { name: 'Ready for development', expectedRevisionId: revisionId }
    })
    const query = { layerId: '12:7' }
    const readPin = () => api.versions.baseline({ params, query })
    await api.versions.setBaseline({ params, body: { ...query, revisionId, expectedToken: null } })
    await ctx.runtime.database
      .insertInto('documentGrant')
      .values({
        id: crypto.randomUUID(),
        ...params,
        userId: dev.userId,
        permission: 'view',
        createdBy: actor.userId
      })
      .execute()
    const { share, secret } = await api.sharing.createShare({
      params,
      body: { permission: 'view' }
    })
    const resolve = () =>
      api.publicSharing.resolveShare({ params: { shareId: share.id }, body: { secret } })
    const restore = () => api.versions.restore({ params: { ...params, versionId: version.id } })
    ctx.setActor(dev)
    expect((await readPin()).baseline).toMatchObject({ current: true, versionId: version.id })
    expect((await preview()).document.checksum).toBe(approved)
    expect(await outcome(restore())).toMatchObject({ status: 403 })
    ctx.setActor(null)
    expect((await resolve()).resolution.documentId).toBe(document.id)
    ctx.setActor(actor)
    await api.sharing.revokeGrant({ params: { ...params, userId: dev.userId } })
    const disabled = await ctx.app.request('/api/v1/documents/' + document.id + '/owner-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'disabled', revision: null })
    })
    expect(disabled.status).toBe(200)
    const assertRevoked = async () => {
      ctx.setActor(null)
      expect(await outcome(resolve())).toMatchObject({ status: 404 })
      ctx.setActor(dev)
      for (const request of [preview, readPin] as const) {
        expect(await outcome(request())).toMatchObject({ status: 404 })
      }
      ctx.setActor(actor)
    }
    await assertRevoked()
    const replacement = await save('B'.repeat(43) + '=', revisionId)
    expect((await readPin()).baseline?.current).toBe(false)
    const result = await restore()
    expect(result.version.restoredFromVersionId).toBe(version.id)
    expect((await preview()).document.checksum).toBe(approved)
    expect(
      (await api.versions.list({ params, query: {} })).versions.some(
        (row) => row.revisionId === replacement
      )
    ).toBe(true)
    await assertRevoked()
  } finally {
    await ctx.runtime.close()
  }
})
