import { test, expect } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'

import { actor, testApp } from './publication-context'
test('a marketing viewer can deliver a signed-off campaign but cannot replace its brand by pasting an entire layout, changing API fields, or saving a legacy document', async () => {
  const ctx = await testApp()
  try {
    const { document } = await ctx.api.documents.create({
      params: { workspaceId: ctx.workspaceId },
      body: { name: 'Campaign' }
    })
    const path = '/api/v1/documents/' + document.id
    const send = (url: string, input: unknown) =>
      ctx.app.request(path + url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input)
      })
    const publish = (content: string | null, revision: string | null = null) =>
      send('/templates/campaignLayout', { name: 'Launch', revision, content })
    const kit = { version: 1, brand: 'Studio & Co', style: 'night', title: 'June', action: 'Join' }
    const published = await publish(JSON.stringify(kit))
    expect(published.status).toBe(200)
    const revision = (await published.json()).items[0].revision
    const guest = { name: 'Staff', userId: 'member', email: 'staff@example.org' }
    const data = {
      revision,
      width: 768,
      title: '<script>hello</script>',
      photo:
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    }
    const render = (body: unknown) => send('/campaign-proof', body)
    ctx.setActor(guest)
    expect((await render(data)).status).toBe(404)
    await ctx.runtime.database
      .insertInto('workspaceMember')
      .values({ userId: guest.userId, workspaceId: ctx.workspaceId, role: 'viewer' })
      .execute()
    for (const extra of [
      { brand: 'Not approved' },
      { logo: 'Other' },
      { style: 'leaf' },
      { action: 'Buy' },
      { ...kit },
      { photo: 'SGVsbG8=' },
      { width: 232 }
    ]) {
      expect((await render({ ...data, ...extra })).status).toBe(400)
    }
    expect((await publish(JSON.stringify({ ...kit, brand: 'Replacement' }), revision)).status).toBe(
      403
    )
    expect(
      await outcome(
        ctx.api.documents.createUpload({
          params: { documentId: document.id },
          body: {
            baseRevisionId: null,
            byteSize: 128,
            checksum: 'A'.repeat(43) + '=',
            contentType: 'application/octet-stream'
          }
        })
      )
    ).toMatchObject({ status: 403 })
    for (const width of [768, 1440]) {
      const res = await render({ ...data, width })
      expect(res.status).toBe(200)
      const output = await res.text()
      expect(output).toContain('Studio &amp; Co')
      expect(output).toContain('Join')
      expect(output).not.toContain('<script>')
      expect(output).toContain('&lt;script&gt;hello')
    }
    ctx.setActor(actor)
    expect((await publish(null, revision)).status).toBe(200)
    ctx.setActor(guest)
    expect((await render(data)).status).toBe(404)
  } finally {
    await ctx.runtime.close()
  }
})
