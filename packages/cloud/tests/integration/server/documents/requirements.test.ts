import { expect, test } from 'bun:test'

import { alice, testApp } from './revision-context'

test('two windows cannot silently overwrite a brief or attach it to a newer design than the one reviewed', async () => {
  const c = await testApp()
  try {
    const initial = await c.save()
    const endpoint = '/api/v1/documents/' + c.documentId + '/requirements?layer=5%3A6'
    const read = async () => (await c.app.request(endpoint)).json()
    const save = (text: string, base: string | null, design = initial) =>
      c.app.request(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, base, design })
      })
    const original = '# Cart\nShow tax\n# Payment\nCard'
    expect(await read()).toMatchObject({ design: initial, history: [] })
    expect((await save(original, null)).status).toBe(200)
    const a = await read(),
      b = await read()
    const editA = original.replace('tax', 'tax and shipping'),
      editB = original.replace('Card', 'Card and cash')
    expect((await save(editA, a.history[0].id)).status).toBe(200)
    const conflict = await save(editB, b.history[0].id)
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toMatchObject({ history: [{ text: editA }, { text: original }] })
    const latest = await c.save()
    const version = (await read()).history[0].id
    const merged = editA.replace('Card', 'Card and cash')
    expect((await save(merged, version)).status).toBe(409)
    expect((await save(merged, version, latest)).status).toBe(200)
    const history = (await read()).history
    expect(history).toHaveLength(3)
    expect(history[0]).toMatchObject({ text: merged, design: latest })
    expect(history[1].design).toBe(initial)
    expect((await c.app.request(endpoint.replace('5%3A6', '8%3A1'))).status).toBe(200)
    expect(await (await c.app.request(endpoint.replace('5%3A6', '8%3A1'))).json()).toMatchObject({
      history: []
    })
    expect((await save('  ', history[0].id, latest)).status).toBe(400)
  } finally {
    await c.runtime.close()
  }
})

test('163 | restore the approved brief without rolling back the design or restoring a revoked reviewer', async () => {
  const reviewer = { userId: 'dev', email: 'dev@example.org', name: 'Developer' }
  let acting = alice
  const c = await testApp({ actor: () => acting })
  try {
    const { documentId } = c
    const endpoint = '/api/v1/documents/' + documentId + '/requirements?layer=1%3A9'
    const save = (text: string, base: string | null, design: string) =>
      c.app.request(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, base, design })
      })
    const before = await c.save()
    const approved = 'Delivery is free'
    const next = 'Delivery costs 10'
    const first = await save(approved, null, before)
    expect(first.status).toBe(200)
    const original = (await first.json()).history[0]
    const design = await c.save()
    const second = await save(next, original.id, design)
    expect(second.status).toBe(200)
    const latest = (await second.json()).history[0]
    await c.runtime.database
      .insertInto('documentGrant')
      .values({
        id: crypto.randomUUID(),
        documentId,
        userId: reviewer.userId,
        permission: 'view',
        createdBy: alice.userId
      })
      .execute()
    acting = reviewer
    expect((await c.app.request(endpoint)).status).toBe(200)
    expect((await save(approved, latest.id, design)).status).toBe(403)
    const thread = endpoint.replace('requirements?', 'requirements/discussion?')
    const comment = () =>
      c.app.request(thread, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ base: null, design, text: 'Does this include tax?' })
      })
    expect((await comment()).status).toBe(200)
    expect((await comment()).status).toBe(409)
    expect(await (await c.app.request(thread)).json()).toMatchObject({
      history: [{ text: 'Does this include tax?' }]
    })
    acting = alice
    expect((await save(approved, original.id, design)).status).toBe(409)
    expect((await save(approved, latest.id, before)).status).toBe(409)
    const restored = await save(original.text, latest.id, design)
    expect(restored.status).toBe(200)
    acting = reviewer
    const result = await (await c.app.request(endpoint)).json()
    expect(result.design).toBe(design)
    expect(result.history).toHaveLength(3)
    expect(result.history[0]).toMatchObject({ text: approved, design })
    expect(result.history[0].id).not.toBe(original.id)
    expect(result.history.slice(1)).toEqual([latest, original])
    const rights = endpoint.split('?')[0] + '/editors'
    expect((await c.app.request(rights)).status).toBe(404)
    acting = alice
    const list = await (await c.app.request(rights)).json()
    const setEditor = (enabled: boolean) =>
      c.app.request(rights, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ grant: list.grants[0].id, expected: !enabled, enabled })
      })
    expect((await setEditor(true)).status).toBe(200)
    expect((await setEditor(true)).status).toBe(409)
    acting = reviewer
    expect((await setEditor(false)).status).toBe(404)
    const revised = await save('Tax included', result.history[0].id, design)
    expect(revised.status).toBe(200)
    const revision = await revised.json()
    expect(revision.design).toBe(design)
    expect(
      await c.runtime.database
        .selectFrom('documentGrant')
        .select('permission')
        .where('documentId', '=', documentId)
        .execute()
    ).toEqual([{ permission: 'view' }])
    acting = alice
    expect((await setEditor(false)).status).toBe(200)
    acting = reviewer
    expect((await save('Stale', revision.history[0].id, design)).status).toBe(403)
    acting = alice
    await c.api.sharing.revokeGrant({ params: { documentId, userId: reviewer.userId } })
    acting = reviewer
    expect((await c.app.request(endpoint)).status).toBe(404)
    expect((await comment()).status).toBe(404)
    expect((await c.app.request(thread)).status).toBe(404)
    expect((await save(next, result.history[0].id, design)).status).toBe(404)
  } finally {
    await c.runtime.close()
  }
})
