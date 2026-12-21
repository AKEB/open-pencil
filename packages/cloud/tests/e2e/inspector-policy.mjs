import assert from 'node:assert/strict'

import { actor, testApp } from '#cloud-tests/integration/server/documents/publication-context'
const manifest = process.argv[2]
assert.ok(manifest)
const ctx = await testApp()
try {
  const { workspaceId } = ctx
  const { document } = await ctx.api.documents.create({
    params: { workspaceId },
    body: { name: 'Launch' }
  })
  const viewer = { userId: 'qa', email: 'qa@example.org', name: 'QA' }
  await ctx.runtime.database
    .insertInto('workspaceMember')
    .values({ workspaceId, userId: viewer.userId, role: 'viewer' })
    .execute()
  const route = '/api/v1/documents/' + document.id + '/templates/inspector'
  const send = (suffix, data) =>
    ctx.app.request(route + suffix, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data)
    })
  const publish = async (content, revision = null) => {
    const result = await send('', { name: 'price@1', content, revision })
    assert.equal(result.status, 200)
    return (await result.json()).items[0]
  }
  const consent = (action, revision) => send('/events', { action, revision })
  const release = await publish(manifest)
  ctx.setActor(viewer)
  const listing = await (await ctx.app.request(route)).json()
  assert.equal((await consent('run', release.revision)).status, 403)
  assert.equal((await consent('install', release.revision)).status, 204)
  assert.equal((await consent('run', release.revision)).status, 204)
  ctx.setActor(actor)
  assert.equal((await send('/policy', { audience: 'editors' })).status, 204)
  ctx.setActor(viewer)
  assert.equal((await consent('run', release.revision)).status, 403)
  assert.equal((await ctx.app.request(route)).status, 403)
  ctx.setActor(actor)
  assert.equal((await send('/policy', { audience: 'all' })).status, 204)
  ctx.setActor(viewer)
  assert.equal((await consent('run', release.revision)).status, 403)
  ctx.setActor(actor)
  const replaced = await publish(manifest.replace('"width"', '"height"'), release.revision)
  const restored = await publish(manifest, replaced.revision)
  assert.notEqual(restored.revision, release.revision)
  ctx.setActor(viewer)
  assert.equal((await consent('install', release.revision)).status, 409)
  assert.equal((await consent('run', restored.revision)).status, 403)
  assert.equal((await consent('install', restored.revision)).status, 204)
  assert.equal((await consent('run', restored.revision)).status, 204)
  ctx.setActor(actor)
  await publish(null, restored.revision)
  ctx.setActor(viewer)
  assert.equal((await consent('run', restored.revision)).status, 409)
  process.stdout.write(JSON.stringify({ listed: listing.items[0], replaced, restored }))
} finally {
  await ctx.runtime.close()
}
