import { expect, test } from 'bun:test'

import { testApp } from './revision-context'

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
