import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'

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

test('T003 T010 T011 T012 T020 T204 T209 F144 | two people with the same name save separate prices, a viewer cannot write, stale offline edits keep the current order', async () => {
  const ctx = await testApp(actor, true)
  try {
    const { api, workspaceId } = ctx
    const author = { ...actor, userId: 'second', email: 'second@example.org' }
    const viewer = { ...actor, userId: 'buyer', email: 'buyer@example.org' }
    const { document } = await api.documents.create({
      params: { workspaceId },
      body: { name: 'Private checkout' }
    })
    const params = { documentId: document.id }
    const save = async (checksum: string, baseRevisionId: string | null) => {
      const bytes = designs.get(checksum)
      if (!bytes) throw new Error('Missing design')
      const file = {
        byteSize: bytes.length,
        contentType: 'application/octet-stream',
        checksum
      } as const
      const upload = await api.documents.createUpload({ params, body: { baseRevisionId, ...file } })
      const row = await ctx.runtime.database
        .selectFrom('upload')
        .select('objectKey')
        .where('id', '=', upload.id)
        .executeTakeFirstOrThrow()
      await ctx.objects.store.write({
        key: row.objectKey,
        bytes,
        checksum,
        contentType: file.contentType
      })
      const committed = await api.documents.commitUpload({
        params: { uploadId: upload.id },
        body: { checksum }
      })
      const current = committed.document.currentRevisionId
      if (!current) throw new Error('No saved version')
      return current
    }

    const folder = process.env.MGLABS_PROJECT_FIXTURE
    const designs = new Map<string, Uint8Array>()
    async function stage(price: number) {
      const bytes = folder
        ? await Bun.file(folder + '/' + price + '.fig').bytes()
        : new TextEncoder().encode(JSON.stringify({ price, screen: 'confirm' }))
      const checksum = createHash('sha256').update(bytes).digest('base64')
      designs.set(checksum, bytes)
      return checksum
    }
    const [original, edited, offline] = await Promise.all([stage(129), stage(149), stage(159)])
    const first = await save(original, null)
    const before = await api.versions.save({
      params,
      body: { name: 'Before sale', expectedRevisionId: first }
    })
    ctx.setActor(author)
    const read = () => api.documents.download({ params })
    expect(await outcome(read())).toMatchObject({ status: 404 })
    async function invite(user: typeof author, permission: 'edit' | 'view') {
      ctx.setActor(actor)
      const invitation = await api.sharing.createInvitation({
        params,
        body: { email: user.email, permission }
      })
      const accept = () =>
        api.sharing.acceptInvitation({
          params: { invitationId: invitation.invitation.id },
          body: { token: invitation.token }
        })
      ctx.setActor(user)
      await accept()
      return accept
    }
    const oldInvite = await invite(viewer, 'view')
    await invite(author, 'edit')
    async function copy(expected: string, label: string) {
      const { document: current } = await read()
      expect(current.checksum).toBe(expected)
      const key = new URL(current.download.url).pathname.slice(1)
      const bytes = await ctx.objects.store.read(key)
      if (!bytes) throw new Error('No bytes')
      expect(createHash('sha256').update(bytes).digest('base64')).toBe(expected)
      if (folder) await Bun.write(folder + '/' + label + '.fig', bytes)
    }
    expect((await read()).document.checksum).toBe(original)
    const second = await save(edited, first)
    await api.versions.save({ params, body: { name: 'Today', expectedRevisionId: second } })
    const revisions = () =>
      ctx.runtime.database
        .selectFrom('documentRevision')
        .select(['id', 'createdBy', 'createdAt'])
        .where('documentId', '=', document.id)
        .execute()
    const saved = await revisions()
    expect(saved.find((r) => r.id === first)?.createdBy).toBe(actor.userId)
    expect(saved.find((r) => r.id === second)?.createdBy).toBe(author.userId)
    expect(saved.every((row) => row.createdAt instanceof Date)).toBe(true)
    ctx.setActor(viewer)
    await copy(edited, 'review')
    await expect(save(original, second)).rejects.toThrow()
    ctx.setActor(actor)
    await expect(save(offline, first)).rejects.toThrow()
    expect((await read()).document.checksum).toBe(edited)
    expect(await revisions()).toHaveLength(2)
    await api.sharing.revokeGrant({ params: { ...params, userId: viewer.userId } })
    await api.versions.restore({ params: { ...params, versionId: before.version.id } })
    await copy(original, 'restored')
    expect(
      (await api.versions.list({ params, query: {} })).versions.some((v) => v.revisionId === second)
    ).toBe(true)
    ctx.setActor(viewer)
    expect(await outcome(read())).toMatchObject({ status: 404 })
    await expect(oldInvite()).rejects.toThrow()
    expect(await outcome(read())).toMatchObject({ status: 404 })
    ctx.setActor(author)
    expect((await read()).document.checksum).toBe(original)
  } finally {
    await ctx.runtime.close()
  }
})
