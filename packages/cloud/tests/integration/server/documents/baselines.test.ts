import { describe, expect, test } from 'bun:test'

import { outcome } from '#cloud-tests/helpers/contract'
import { createRevisionCompactionService } from '#cloud/server'

import { expectDefined } from '@open-pencil/test-support/assert'

import { testApp, DAY_MS, alice } from './revision-context'
describe('Cloud handoff baselines', () => {
  test('compare-and-set binds the saved revision, keeps names and survives restore', async () => {
    const c = await testApp()
    try {
      const revisionId = await c.save()
      const params = { documentId: c.documentId },
        query = { layerId: '1:8' }
      const v = c.api.versions
      const named = await v.save({ params, body: { name: 'Ready' } })
      const reserve = () =>
        v.save({ params, body: { name: 'Before geometry merge', expectedRevisionId: revisionId } })
      expect((await reserve()).version.name).toBe('Ready')
      const pin = () =>
        v.setBaseline({ params, body: { ...query, revisionId, expectedToken: null } })
      const results = await Promise.all([outcome(pin()), outcome(pin())])
      expect(results).toContain('ok')
      expect(results).toContainEqual(expect.objectContaining({ status: 409 }))
      const { baseline } = await v.baseline({ params, query })
      expect(baseline).toMatchObject({
        current: true,
        versionId: named.version.id,
        createdBy: { id: 'alice' }
      })
      const next = await c.save()
      expect(await outcome(reserve())).toMatchObject({ status: 409 })
      expect(
        (
          await v.save({
            params,
            body: { name: 'Before geometry merge', expectedRevisionId: next }
          })
        ).version.revisionId
      ).toBe(next)
      expect(
        await outcome(
          v.setBaseline({
            params,
            body: { ...query, revisionId, expectedToken: expectDefined(baseline).token }
          })
        )
      ).toMatchObject({ status: 409 })
      expect((await v.baseline({ params, query })).baseline).toEqual({
        ...expectDefined(baseline),
        current: false
      })
      const replaced = await v.setBaseline({
        params,
        body: { ...query, revisionId: next, expectedToken: expectDefined(baseline).token }
      })
      expect(replaced.baseline?.token).not.toBe(expectDefined(baseline).token)
      await v.restore({ params: { ...params, versionId: named.version.id } })
      expect((await v.baseline({ params, query })).baseline).toEqual({
        ...expectDefined(replaced.baseline),
        current: false
      })
      expect((await c.history()).versions.some((row) => row.name === 'Ready')).toBe(true)
      expect(
        await v.setBaseline({
          params,
          body: {
            ...query,
            revisionId: null,
            expectedToken: expectDefined(replaced.baseline).token
          }
        })
      ).toEqual({ baseline: null })
    } finally {
      await c.runtime.close()
    }
  })
  test('another signed-in editor saves before merge, the owner must review again, then both see the restored checkpoint', async () => {
    const c = await testApp()
    try {
      const { database: db } = c.runtime
      const peer = { userId: crypto.randomUUID(), name: 'Peer', email: 'peer@example.org' }
      await db
        .insertInto('user')
        .values({
          id: peer.userId,
          name: peer.name,
          email: peer.email,
          emailVerified: true,
          image: null
        })
        .execute()
      await db
        .insertInto('workspaceMember')
        .values({ workspaceId: c.workspaceId, userId: peer.userId, role: 'editor' })
        .execute()
      const second = c.openSession(peer)
      const params = { documentId: c.documentId }
      const reviewed = await c.save()
      const checkpoint = (expectedRevisionId: string) =>
        c.api.versions.save({ params, body: { name: 'Before geometry merge', expectedRevisionId } })
      const changed = await c.save(second)
      expect(await outcome(checkpoint(reviewed))).toMatchObject({ status: 409 })
      const { version } = await checkpoint(changed)
      expect(version.revisionId).toBe(changed)
      const merged = await c.save()
      const result = await c.api.versions.restore({ params: { ...params, versionId: version.id } })
      expect(c.restoredDocuments).toEqual([c.documentId])
      const [owner, editor] = await Promise.all([
        c.history(),
        second.versions.list({ params, query: {} })
      ])
      const revisionId = expectDefined(result.document.currentRevisionId)
      expect(revisionId).not.toBe(merged)
      for (const view of [owner, editor])
        expect(view.versions.find((v) => v.current)).toMatchObject({
          revisionId,
          restoredFromVersionId: version.id
        })
      const [before, restored] = await Promise.all([
        c.api.versions.download({ params: { ...params, versionId: version.id } }),
        second.versions.download({ params: { ...params, versionId: result.version.id } })
      ])
      expect(expectDefined(restored).document.download.url).toBe(
        expectDefined(before).document.download.url
      )
    } finally {
      await c.runtime.close()
    }
  })
  test('viewers cannot pin, revoked accounts cannot read', async () => {
    let actor = alice
    const c = await testApp({ actor: () => actor })
    try {
      const revisionId = await c.save()
      const documentId = c.documentId,
        params = { documentId },
        query = { layerId: '10:1' }
      const body = { ...query, revisionId, expectedToken: null }
      const v = c.api.versions
      const { baseline } = await v.setBaseline({ params, body })
      await c.runtime.database
        .insertInto('documentGrant')
        .values({
          id: crypto.randomUUID(),
          documentId,
          userId: 'bob',
          permission: 'view',
          createdBy: 'alice'
        })
        .execute()
      actor = { userId: 'bob', email: 'bob@example.com', name: 'Bob' }
      expect((await v.baseline({ params, query })).baseline).toEqual(baseline)
      expect(await outcome(v.setBaseline({ params, body }))).toMatchObject({ status: 403 })
      expect(
        await outcome(
          v.restore({
            params: { documentId, versionId: expectDefined(expectDefined(baseline).versionId) }
          })
        )
      ).toMatchObject({ status: 403 })
      await c.runtime.database.deleteFrom('documentGrant').where('userId', '=', 'bob').execute()
      expect(await outcome(v.baseline({ params, query }))).toMatchObject({ status: 404 })
      expect(
        await outcome(
          v.download({
            params: { documentId, versionId: expectDefined(expectDefined(baseline).versionId) }
          })
        )
      ).toMatchObject({ status: 404 })
    } finally {
      await c.runtime.close()
    }
  })
  test('retention leaves an unavailable pin rather than silently switching versions', async () => {
    const c = await testApp({ fullHistory: false })
    try {
      const revisionId = await c.save()
      const params = { documentId: c.documentId },
        query = { layerId: '4:5' }
      const { baseline } = await c.api.versions.setBaseline({
        params,
        body: { ...query, revisionId, expectedToken: null }
      })
      await c.age(40 * DAY_MS)
      await c.save()
      const check = async () =>
        expect((await c.api.versions.baseline({ params, query })).baseline).toMatchObject({
          token: expectDefined(baseline).token,
          versionId: null
        })
      await check()
      const result = await createRevisionCompactionService(c.runtime.database, c.objects.store, {
        policy: c.policy
      }).compactRevisions({ batchSize: 100, graceMs: DAY_MS })
      expect(result.versionsPruned).toBe(1)
      await check()
    } finally {
      await c.runtime.close()
    }
  })
})

test('handoff feed publishes only committed approvals, pages once and refuses an unrelated account', async () => {
  let actor = alice
  const c = await testApp({ actor: () => actor })
  try {
    const documentId = c.documentId,
      params = { documentId }
    const path = '/api/v1/documents/' + documentId + '/handoff-events'
    const revisionId = await c.save()
    const body = { layerId: '4:7', revisionId, expectedToken: null }
    const v = c.api.versions
    const { baseline } = await v.setBaseline({ params, body })
    expect(await outcome(v.setBaseline({ params, body }))).toMatchObject({ status: 409 })
    await v.setBaseline({
      params,
      body: { ...body, revisionId: null, expectedToken: expectDefined(baseline).token }
    })
    const first = await (await c.app.request(path + '?limit=1')).json()
    expect(first).toMatchObject({
      version: 1,
      more: true,
      items: [{ type: 'baseline.set', revisionId }]
    })
    const second = await (await c.app.request(path + '?after=' + first.next)).json()
    expect(second).toMatchObject({ more: false, items: [{ type: 'baseline.cleared' }] })
    expect(second.items).toHaveLength(1)
    const layerHistory = path + '?layer=4%3A7'
    const audit = await c.app.request(layerHistory)
    expect(audit.headers.get('cache-control')).toContain('no-store')
    const history = await audit.json()
    expect(history).toMatchObject({ layer: '4:7', events: [{ revisionId: null }, { revisionId }] })
    expect(history.latestSave).toMatchObject({ revisionId })
    expect(history.latestSave).not.toHaveProperty('email')
    const updated = await c.save()
    expect(updated).not.toBe(revisionId)
    const next = await (await c.app.request(layerHistory)).json()
    expect(next.latestSave.revisionId).toBe(updated)
    expect(next.events).toEqual(history.events)
    expect(history.events).toHaveLength(2)
    expect(history.events[0].id).not.toEqual(history.events[1].id)
    expect(await (await c.app.request(path + '?layer=other')).json()).toMatchObject({ events: [] })
    expect((await c.app.request(layerHistory + '&after=1')).status).toBe(400)
    expect((await c.app.request(path + '?limit=101')).status).toBe(400)
    actor = { userId: 'stranger', email: 'stranger@example.org', name: 'Stranger' }
    expect((await c.app.request(path)).status).toBe(404)
    expect((await c.app.request(layerHistory)).status).toBe(404)
  } finally {
    await c.runtime.close()
  }
})

test('another editor changes a price, the owner saves, and a viewer cannot report or impersonate an editor', async () => {
  let actor = alice
  const c = await testApp({ actor: () => actor })
  const designer = { userId: crypto.randomUUID(), name: 'Alex', email: 'alex@example.org' }
  const db = c.runtime.database
  try {
    const { documentId, workspaceId } = c
    await db
      .insertInto('user')
      .values({
        id: designer.userId,
        name: designer.name,
        email: designer.email,
        emailVerified: true,
        image: null
      })
      .execute()
    await db
      .insertInto('workspaceMember')
      .values({ workspaceId, userId: designer.userId, role: 'editor' })
      .execute()
    const revisionId = await c.save()
    const params = { documentId }
    await c.api.versions.save({ params, body: { name: 'Approved' } })
    await c.api.versions.setBaseline({
      params,
      body: { layerId: 'checkout', revisionId, expectedToken: null }
    })
    const info = await db
      .selectFrom('document')
      .select('collaborationEpoch')
      .where('id', '=', documentId)
      .executeTakeFirstOrThrow()
    const url = '/api/v1/documents/' + documentId
    const room = 'cloud:' + documentId + ':' + info.collaborationEpoch
    const history = async () => (await c.app.request(url + '/handoff-events?layer=checkout')).json()
    const post = (changes: object = {}) =>
      c.app.request(url + '/layer-touches', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ layers: ['price', 'price'], room, ...changes })
      })
    actor = designer
    expect((await post({ actor: 'alice' })).status).toBe(400)
    expect((await post({ room: 'cloud:' + documentId + ':999999' })).status).toBe(409)
    expect((await post()).status).toBe(204)
    actor = alice
    expect((await history()).edits).toEqual([])
    await c.save()
    const notices = await history()
    expect(notices.latestSave.author).not.toBe('Alex')
    expect(notices.edits).toEqual([
      { author: 'Alex', layerId: 'price', createdAt: expect.any(String) }
    ])
    await c.api.workspaces.updateMember({
      params: { workspaceId, userId: designer.userId },
      body: { role: 'viewer' }
    })
    actor = designer
    expect((await post()).status).toBe(404)
    expect((await c.app.request(url + '/handoff-events?layer=checkout')).status).toBe(404)
  } finally {
    await c.runtime.close()
  }
})
