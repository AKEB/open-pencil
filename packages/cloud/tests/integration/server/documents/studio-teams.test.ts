import { test, expect } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'

import { testApp } from './publication-context'

test('two owners pool teams for an organisation. Link restrictions cover both old and new links while another organisation and team roles stay isolated', async () => {
  const actor = { userId: crypto.randomUUID(), email: 'director@example.org', name: 'Director' }
  const employee = crypto.randomUUID()
  const context = await testApp(actor, true)
  const { api, workspaceId: root, setActor } = context
  const lead = { userId: crypto.randomUUID(), email: 'lead@example.org', name: 'Lead' }
  const vendor = { userId: crypto.randomUUID(), email: 'vendor@example.org', name: 'Vendor' }
  try {
    const make = async (workspaceId: string) =>
      (await api.documents.create({ params: { workspaceId }, body: { name: 'Dashboard' } }))
        .document.id
    const add = async (name: string) =>
      (await api.workspaces.create({ body: { name } })).workspace.id
    const home = await make(root)
    const apiPath = (doc: string) => '/api/v1/documents/' + doc + '/studio'
    const request = (doc: string, action: unknown, revision: string | null = null) =>
      context.app.request(apiPath(doc), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision, action })
      })
    const state = async (doc: string) => (await context.app.request(apiPath(doc))).json()
    const share = (documentId: string, password?: string) =>
      api.sharing.createShare({ params: { documentId }, body: { permission: 'view', password } })
    const read = ({ share: link, secret }: Awaited<ReturnType<typeof share>>) =>
      api.publicSharing.resolveShare({ params: { shareId: link.id }, body: { secret } })
    await context.runtime.database
      .insertInto('user')
      .values(
        [actor, lead, vendor, { userId: employee, name: 'Staff', email: 'staff@example.org' }].map(
          (person) => ({
            id: person.userId,
            name: person.name,
            email: person.email,
            emailVerified: true,
            image: null
          })
        )
      )
      .execute()
    setActor(vendor)
    const unrelated = await add('Private')
    const outside = await make(unrelated)
    const publicLink = await share(outside)
    setActor(lead)
    const team = await add('Production'),
      related = await make(team)
    const old = await share(related)
    const join = { type: 'join', parentId: root }
    expect((await request(related, join)).status).toBe(404)
    await context.runtime.database
      .insertInto('workspaceMember')
      .values([
        { workspaceId: root, userId: lead.userId, role: 'admin' },
        { workspaceId: team, userId: actor.userId, role: 'admin' },
        { workspaceId: team, userId: employee, role: 'viewer' }
      ])
      .execute()
    expect((await request(related, join)).status).toBe(200)
    setActor(actor)
    const listing = await state(home)
    expect(listing.teams).toHaveLength(2)
    expect(listing.teams.find((t: { id: string }) => t.id === team).parentId).toBe(root)
    expect((await context.app.request(apiPath(outside))).status).toBe(404)
    await api.workspaces.updateMember({
      params: { workspaceId: team, userId: employee },
      body: { role: 'editor' }
    })
    expect(
      (await api.workspaces.members({ params: { workspaceId: team } })).members
    ).toContainEqual(expect.objectContaining({ userId: employee, role: 'editor' }))
    await expect(
      api.workspaces.updateMember({
        params: { workspaceId: unrelated, userId: employee },
        body: { role: 'admin' }
      })
    ).rejects.toBeDefined()
    const disabled = { type: 'policy', mode: 'disabled' }
    expect((await request(home, disabled)).status).toBe(200)
    expect((await request(home, { type: 'policy', mode: 'inherit' })).status).toBe(409)
    setActor(lead)
    expect(
      (await request(home, { type: 'policy', mode: 'inherit' }, (await state(home)).revision))
        .status
    ).toBe(403)
    expect(
      (await request(related, { type: 'join', parentId: null }, (await state(related)).revision))
        .status
    ).toBe(403)
    expect(await outcome(share(related))).toMatchObject({ status: 403 })
    setActor(null)
    expect(await outcome(read(old))).toMatchObject({ status: 404 })
    expect((await read(publicLink)).resolution.documentId).toBe(outside)
    setActor(actor)
    expect(
      (await request(home, { type: 'policy', mode: 'password' }, (await state(home)).revision))
        .status
    ).toBe(200)
    setActor(lead)
    expect(await outcome(share(related))).toMatchObject({ status: 403 })
    expect((await share(related, 'Password 91!')).share.protected).toBe(true)
    const folder = (name: string, parentId: string | null = null) => ({
      type: 'folder',
      name,
      parentId
    })
    const apply = async (doc: string, action: unknown) =>
      request(doc, action, (await state(doc)).revision)
    expect((await apply(related, folder('Production'))).status).toBe(200)
    const parent = (await state(related)).folders[0].id
    expect((await apply(related, folder('Orders', parent))).status).toBe(200)
    const child = (await state(related)).folders.find(
      (f: { name: string }) => f.name === 'Orders'
    ).id
    expect((await apply(related, { type: 'file', folderId: child })).status).toBe(200)
    expect((await state(related)).folderId).toBe(child)
    expect((await state(related)).files).toEqual([
      { id: related, name: 'Dashboard', folderId: child }
    ])
    expect((await state(home)).files).toEqual([])
    expect((await apply(related, { type: 'remove', id: child })).status).toBe(409)
    expect((await apply(home, { type: 'file', folderId: child })).status).toBe(404)
    expect((await state(home)).folders).toEqual([])
    expect((await apply(related, disabled)).status).toBe(200)
    expect(await outcome(share(related, 'Password 91!'))).toMatchObject({ status: 403 })
    expect((await share(home, 'Password 91!')).share.protected).toBe(true)
    // The production owner hands off just Orders and its nested file. The other file stays with Production.
    const retained = await make(team)
    const cover = await make(team)
    expect((await apply(cover, { type: 'file', folderId: parent })).status).toBe(200)
    const params = { documentId: related }
    const checksum = 'A'.repeat(43) + '='
    const upload = await api.documents.createUpload({
      params,
      body: {
        baseRevisionId: null,
        byteSize: 128,
        checksum,
        contentType: 'application/octet-stream'
      }
    })
    const move = { type: 'transfer', id: parent, target: root, ownerId: actor.userId }
    expect((await apply(retained, move)).status).toBe(409)
    const db = context.runtime.database
    const put = async (id: string) => {
      const row = await db
        .selectFrom('upload')
        .select(['objectKey', 'byteSize', 'checksum'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow()
      context.objects.put(row.objectKey, {
        byteSize: Number(row.byteSize),
        checksum: row.checksum,
        checksumVerification: 'native',
        contentType: 'application/octet-stream'
      })
    }
    const photo = { name: '0a1b', checksum: 'P'.repeat(43) + '=' }
    const { uploads } = await api.documents.requestImageUploads({
      params,
      body: { images: [{ checksum: photo.checksum, byteSize: 1000 }] }
    })
    const offer = uploads[0]
    if (!offer) throw new Error('Expected one shared asset upload')
    await put(offer.uploadId)
    await api.documents.commitImageUploads({
      params,
      body: { uploads: [{ uploadId: offer.uploadId, checksum: photo.checksum }] }
    })
    await put(upload.id)
    await api.documents.commitUpload({
      params: { uploadId: upload.id },
      body: { checksum, images: [photo] }
    })
    const coverHash = 'C'.repeat(43) + '='
    const second = await api.documents.createUpload({
      params: { documentId: cover },
      body: {
        baseRevisionId: null,
        byteSize: 80,
        checksum: coverHash,
        contentType: 'application/octet-stream'
      }
    })
    await put(second.id)
    await api.documents.commitUpload({
      params: { uploadId: second.id },
      body: { checksum: coverHash, images: [photo] }
    })
    await api.versions.save({ params, body: { name: 'Client sign-off', description: 'Approved' } })
    await api.comments.createThread({
      params,
      body: {
        pageId: '0:1',
        pageName: 'Page 1',
        nodeId: null,
        nodeName: null,
        offsetX: null,
        offsetY: null,
        x: 10,
        y: 20,
        body: 'Ship the blue button'
      }
    })
    expect((await apply(related, move)).status).toBe(409)
    expect((await apply(related, { type: 'policy', mode: 'inherit' })).status).toBe(200)
    const legacy = await share(related, 'Password 91!')
    for (const invalid of [
      { ...move, ownerId: vendor.userId },
      { ...move, target: unrelated, ownerId: vendor.userId }
    ]) {
      expect((await apply(related, invalid)).status).toBe(invalid.target === unrelated ? 404 : 409)
      expect((await state(related)).workspaceId).toBe(team)
    }
    // Leaving a document behind would break its image. Resolve the conflict by moving both together.
    expect((await apply(cover, { type: 'file', folderId: null })).status).toBe(200)
    expect((await apply(related, move)).status).toBe(409)
    const images = async (documentId: string) =>
      (await api.documents.download({ params: { documentId } })).document.images
    expect(await images(cover)).toMatchObject([photo])
    expect(await images(related)).toMatchObject([photo])
    expect((await apply(cover, { type: 'file', folderId: parent })).status).toBe(200)
    expect((await apply(related, move)).status).toBe(200)
    expect((await state(retained)).folders).toEqual([])
    expect((await state(retained)).workspaceId).toBe(team)
    expect((await apply(retained, move)).status).toBe(409)
    setActor(actor)
    expect((await state(home)).files).toHaveLength(2)
    expect((await state(cover)).workspaceId).toBe(root)
    expect((await state(related)).folderId).toBe(child)
    expect((await api.versions.list({ params, query: {} })).versions.map((v) => v.name)).toContain(
      'Client sign-off'
    )
    expect((await api.comments.list({ params })).threads[0]?.comments[0]?.body).toBe(
      'Ship the blue button'
    )
    const held = async (workspaceId: string) =>
      Number(
        (
          await db
            .selectFrom('workspaceStorageUsage')
            .select('committedBytes')
            .where('workspaceId', '=', workspaceId)
            .executeTakeFirstOrThrow()
        ).committedBytes
      )
    expect(await images(related)).toMatchObject([photo])
    expect(await images(cover)).toMatchObject([photo])
    expect(await held(root)).toBe(1208)
    expect(await held(team)).toBe(0)
    setActor(null)
    expect(await outcome(read(legacy))).toMatchObject({ status: 404 })
  } finally {
    await context.runtime.close()
  }
})
